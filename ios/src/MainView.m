#import "MainView.h"
#import "Core.h"
#import "Pages.h"

/// 网页发来的消息不直接连着界面：不然两边互相拿着，谁也放不掉
@interface Relay : NSObject <WKScriptMessageHandler>
@property (nonatomic, weak) id<WKScriptMessageHandler> to;
@end
@implementation Relay
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m { [self.to userContentController:c didReceiveScriptMessage:m]; }
@end

@interface MainView () <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, UIGestureRecognizerDelegate>
@end

@implementation MainView {
    BOOL full;     // 正在全屏播放
    BOOL portrait; // 全屏的是竖着的视频
    BOOL loaded;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.clipsToBounds = YES;
    WKWebViewConfiguration *c = [WKWebViewConfiguration new];
    c.allowsInlineMediaPlayback = YES;
    c.allowsPictureInPictureMediaPlayback = YES;
    c.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    Relay *r = [Relay new];
    r.to = self;
    [c.userContentController addScriptMessageHandler:r name:@"host"];
    _web = [[WKWebView alloc] initWithFrame:self.view.bounds configuration:c];
    _web.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    _web.navigationDelegate = self;
    _web.UIDelegate = self;
    _web.opaque = NO; // 网页还没画出来的时候，露出和主题一样的底色，不闪白
    _web.scrollView.scrollEnabled = NO; // 滚动都在页面里面，整页不跟着橡皮筋似的动
    _web.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    _web.allowsLinkPreview = NO;
    if (@available(iOS 16.4, *)) _web.inspectable = Core.testing;
    [self.view addSubview:_web];
    // 从左边缘往右滑：退一步，和播放器里的返回一样
    UIScreenEdgePanGestureRecognizer *g = [[UIScreenEdgePanGestureRecognizer alloc] initWithTarget:self action:@selector(edge:)];
    g.edges = UIRectEdgeLeft;
    g.delegate = self;
    [_web addGestureRecognizer:g];
    [self paint];
    self.lightBars = !Core.dark;
    Core.view = self;
    [Core start];
    if (Core.url) [self load];
}

- (void)paint {
    self.view.backgroundColor = Core.page;
    _web.backgroundColor = Core.page;
    _web.scrollView.backgroundColor = Core.page;
    NSString *t = Core.theme;
    self.view.window.overrideUserInterfaceStyle = [t isEqual:@"dark"] ? UIUserInterfaceStyleDark : [t isEqual:@"light"] ? UIUserInterfaceStyleLight : UIUserInterfaceStyleUnspecified;
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    [self paint];
}

- (void)load {
    if (!Core.url) return;
    loaded = NO;
    WKUserContentController *u = _web.configuration.userContentController;
    [u removeAllUserScripts];
    NSString *start = [NSString stringWithFormat:@"window.__host={dark:%@}", Core.systemDark ? @"true" : @"false"];
    [u addUserScript:[[WKUserScript alloc] initWithSource:start injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];
    NSHTTPCookie *cookie = [NSHTTPCookie cookieWithProperties:@{NSHTTPCookieName: @"jzui", NSHTTPCookieValue: Core.token, NSHTTPCookieDomain: Core.url.host, NSHTTPCookiePath: @"/"}];
    [_web.configuration.websiteDataStore.httpCookieStore setCookie:cookie completionHandler:^{
        [self.web loadRequest:[NSURLRequest requestWithURL:Core.url cachePolicy:NSURLRequestReloadIgnoringLocalCacheData timeoutInterval:60]];
    }];
}

- (void)run:(NSString *)js { if (loaded) [_web evaluateJavaScript:js completionHandler:nil]; }

- (void)showFatal:(NSString *)text {
    UITextView *t = [[UITextView alloc] initWithFrame:self.view.bounds];
    t.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    t.editable = NO;
    t.text = text;
    t.font = [UIFont systemFontOfSize:15];
    t.textAlignment = NSTextAlignmentCenter;
    t.textColor = UIColor.systemGrayColor;
    t.backgroundColor = Core.page;
    t.textContainerInset = UIEdgeInsetsMake(self.view.bounds.size.height * 0.4, 28, 28, 28);
    [self.view addSubview:t];
}

// ---------- 网页 ----------
- (void)webView:(WKWebView *)w didFinishNavigation:(WKNavigation *)n {
    loaded = YES;
    [self dark];
}

- (void)webView:(WKWebView *)w didFailProvisionalNavigation:(WKNavigation *)n withError:(NSError *)e {
    if (e.code == NSURLErrorCancelled) return;
    [Core trace:[@"界面没载入：" stringByAppendingString:e.localizedDescription]];
    // 刚从后台回来时主程序的端口可能还没重新打开：等一下再来
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 600 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ [self load]; });
}

/// 内存紧张时系统会收走网页的进程
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w {
    [Core trace:@"界面的网页进程没了，重新载入"];
    [self load];
}

- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSURL *u = a.request.URL;
    BOOL own = Core.url && [u.host isEqual:Core.url.host] && [u.port isEqual:Core.url.port];
    if (own || !a.targetFrame.isMainFrame) { decide(WKNavigationActionPolicyAllow); return; }
    decide(WKNavigationActionPolicyCancel);
    if ([u.scheme hasPrefix:@"http"]) [UIApplication.sharedApplication openURL:u options:@{} completionHandler:nil];
}

- (WKWebView *)webView:(WKWebView *)w createWebViewWithConfiguration:(WKWebViewConfiguration *)c forNavigationAction:(WKNavigationAction *)a windowFeatures:(WKWindowFeatures *)f {
    if ([a.request.URL.scheme hasPrefix:@"http"]) [UIApplication.sharedApplication openURL:a.request.URL options:@{} completionHandler:nil];
    return nil;
}

- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
    if (!m.frameInfo.isMainFrame || ![m.body isKindOfClass:NSDictionary.class]) return;
    NSString *name = m.body[@"m"];
    NSDictionary *p = [m.body[@"p"] isKindOfClass:NSDictionary.class] ? m.body[@"p"] : @{};
    if ([name isEqual:@"full"]) {
        full = [p[@"on"] boolValue];
        portrait = [p[@"h"] doubleValue] > [p[@"w"] doubleValue];
        [self turn];
    } else if ([name isEqual:@"face"]) {
        portrait = [p[@"h"] doubleValue] > [p[@"w"] doubleValue];
        if (full) [self turn];
    }
}

// ---------- 状态栏、方向 ----------
- (void)setLightBars:(BOOL)v { _lightBars = v; [self setNeedsStatusBarAppearanceUpdate]; }
- (UIStatusBarStyle)preferredStatusBarStyle { return self.lightBars ? UIStatusBarStyleDarkContent : UIStatusBarStyleLightContent; }
- (BOOL)prefersStatusBarHidden { return full; }
- (BOOL)prefersHomeIndicatorAutoHidden { return full; }
- (UIRectEdge)preferredScreenEdgesDeferringSystemGestures { return full ? UIRectEdgeAll : UIRectEdgeNone; }
- (UIStatusBarAnimation)preferredStatusBarUpdateAnimation { return UIStatusBarAnimationFade; }

/// 手机平时竖着用，全屏播放跟着视频的方向；平板随意
- (UIInterfaceOrientationMask)supportedInterfaceOrientations {
    if (self.traitCollection.userInterfaceIdiom == UIUserInterfaceIdiomPad) return UIInterfaceOrientationMaskAll;
    return full && !portrait ? UIInterfaceOrientationMaskLandscape : UIInterfaceOrientationMaskPortrait;
}

- (void)turn {
    [self setNeedsStatusBarAppearanceUpdate];
    [self setNeedsUpdateOfHomeIndicatorAutoHidden];
    [self setNeedsUpdateOfScreenEdgesDeferringSystemGestures];
    [self setNeedsUpdateOfSupportedInterfaceOrientations];
    if (self.traitCollection.userInterfaceIdiom == UIUserInterfaceIdiomPad) return;
    UIWindowSceneGeometryPreferencesIOS *g = [[UIWindowSceneGeometryPreferencesIOS alloc] initWithInterfaceOrientations:self.supportedInterfaceOrientations];
    [self.view.window.windowScene requestGeometryUpdateWithPreferences:g errorHandler:^(NSError *e) { NSLog(@"转不过来：%@", e); }];
}

- (void)dark { [self run:[NSString stringWithFormat:@"window.__dark&&window.__dark(%@)", Core.systemDark ? @"true" : @"false"]]; }

- (void)traitCollectionDidChange:(UITraitCollection *)was {
    [super traitCollectionDidChange:was];
    [self paint];
    [self dark];
}

// ---------- 返回 ----------
- (void)edge:(UIScreenEdgePanGestureRecognizer *)g {
    if (g.state != UIGestureRecognizerStateEnded) return;
    if ([g translationInView:self.view].x > 60 || [g velocityInView:self.view].x > 400) [self run:@"window.__back&&window.__back()"];
}
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)g shouldRecognizeSimultaneouslyWithGestureRecognizer:(UIGestureRecognizer *)o { return NO; }
- (BOOL)gestureRecognizer:(UIGestureRecognizer *)g shouldBeRequiredToFailByGestureRecognizer:(UIGestureRecognizer *)o { return YES; }

@end
