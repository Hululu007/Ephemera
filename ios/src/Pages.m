#import "Pages.h"
#import "MainView.h"
#import <Network/Network.h>

// 苹果的网页组件不让程序看到网页发出的请求：在每个页面（包括套在里面的）最先运行这段，由它报告
static NSString *const HOOK = @"(function(){if(window.__jzs)return;window.__jzs=1;var seen={};"
    // 图片、样式、脚本一看就不是视频，不报
    "var skip=/\\.(js|mjs|css|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot|html?|map|wasm)([?#]|$)/i;"
    "function say(u,h){try{u=new URL(u,document.baseURI).href}catch(e){return}if(!/^https?:/.test(u)||skip.test(u)||seen[u])return;seen[u]=1;"
    "try{webkit.messageHandlers.sniff.postMessage({u:u,r:document.URL,h:h||{}})}catch(e){}}"
    "var X=XMLHttpRequest.prototype,xo=X.open,xs=X.send,xh=X.setRequestHeader;"
    "X.open=function(m,u){this.__u=u;this.__h={};return xo.apply(this,arguments)};"
    "X.setRequestHeader=function(k,v){if(this.__h)this.__h[k]=String(v);return xh.apply(this,arguments)};"
    "X.send=function(){say(this.__u,this.__h);return xs.apply(this,arguments)};"
    "var f=window.fetch;if(f)window.fetch=function(a,o){try{var h={};var src=(o&&o.headers)||(a&&a.headers);if(src)new Headers(src).forEach(function(v,k){h[k]=v});say(a&&a.url||a,h)}catch(e){}return f.apply(this,arguments)};"
    "function own(P,k){var d=Object.getOwnPropertyDescriptor(P,k);if(d&&d.set)Object.defineProperty(P,k,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){if(this instanceof HTMLMediaElement||this.parentNode instanceof HTMLMediaElement||P===HTMLSourceElement.prototype)say(v);return d.set.call(this,v)}})}"
    "own(HTMLMediaElement.prototype,'src');own(HTMLSourceElement.prototype,'src');"
    "var sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(k,v){if(/^src$/i.test(k)&&/^(VIDEO|AUDIO|SOURCE)$/.test(this.tagName))say(v);return sa.apply(this,arguments)};"
    "var pl=HTMLMediaElement.prototype.play;HTMLMediaElement.prototype.play=function(){this.muted=true;return pl.apply(this,arguments)};"
    "function scan(){document.querySelectorAll('video,audio,video source,audio source').forEach(function(e){if(e.muted===false)e.muted=true;var u=e.currentSrc||e.src;if(u)say(u)})}"
    "new MutationObserver(scan).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});"
    "try{new PerformanceObserver(function(l){l.getEntries().forEach(function(e){if(!/^(img|css|script|link|beacon)$/.test(e.initiatorType))say(e.name)})}).observe({type:'resource',buffered:true})}catch(e){}"
    "window.open=function(){return null};window.alert=function(){};window.confirm=function(){return false};window.prompt=function(){return null};"
    "if(window===top)document.addEventListener('DOMContentLoaded',function(){scan();try{webkit.messageHandlers.sniff.postMessage({ready:1})}catch(e){}})})()";

@interface Page : NSObject <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
@property (nonatomic) NSNumber *ident;
@property (nonatomic) WKWebView *web;
@property (nonatomic) NSString *ua;
@end

static NSMutableDictionary<NSNumber *, Page *> *pages;
static WKWebsiteDataStore *store;
static NSInteger rid;

static void event(NSNumber *ident, NSString *name, NSString *error) {
    [Core trace:[NSString stringWithFormat:@"网页 %@ %@ %@", ident, name, error ?: @""]];
    NSMutableDictionary *o = [@{@"id": ident, @"name": name} mutableCopy];
    if (error) o[@"error"] = error;
    [Core notify:@"page.event" with:o];
}

@implementation Page

- (void)ask:(NSString *)url main:(BOOL)main headers:(NSDictionary *)headers then:(void (^)(BOOL cancel))then {
    NSURL *u = [NSURL URLWithString:url];
    [store.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *all) {
        NSMutableArray *mine = [NSMutableArray array];
        for (NSHTTPCookie *c in all) {
            NSString *d = [c.domain hasPrefix:@"."] ? [c.domain substringFromIndex:1] : c.domain;
            if (([u.host isEqual:d] || [u.host hasSuffix:[@"." stringByAppendingString:d]]) && [u.path.length ? u.path : @"/" hasPrefix:c.path]) [mine addObject:[NSString stringWithFormat:@"%@=%@", c.name, c.value]];
        }
        NSMutableDictionary *q = [@{@"id": self.ident, @"rid": @(++rid), @"url": url, @"main": @(main), @"headers": headers ?: @{}, @"ua": self.ua ?: @""} mutableCopy];
        if (mine.count) q[@"cookie"] = [mine componentsJoinedByString:@"; "];
        [Core ask:@"page.request" with:q timeout:6 done:^(id r) { then([r isKindOfClass:NSDictionary.class] && [r[@"cancel"] boolValue]); }];
    }];
}

- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
    NSDictionary *b = m.body;
    if (![b isKindOfClass:NSDictionary.class]) return;
    if (b[@"ready"]) { event(self.ident, @"dom-ready", nil); return; }
    NSString *u = b[@"u"];
    if (![u isKindOfClass:NSString.class]) return;
    NSMutableDictionary *h = [NSMutableDictionary dictionary];
    if ([b[@"h"] isKindOfClass:NSDictionary.class]) [h addEntriesFromDictionary:b[@"h"]];
    if (!h[@"Referer"] && [b[@"r"] hasPrefix:@"http"]) h[@"Referer"] = b[@"r"];
    [self ask:u main:NO headers:h then:^(BOOL cancel) {}];
}

- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    NSString *u = a.request.URL.absoluteString;
    if (!a.targetFrame) { decide(WKNavigationActionPolicyCancel); return; } // 弹出的新窗口
    if (![u hasPrefix:@"http"]) { decide([u hasPrefix:@"about:"] || [u hasPrefix:@"blob:"] || [u hasPrefix:@"data:"] ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel); return; }
    NSMutableDictionary *h = [(a.request.allHTTPHeaderFields ?: @{}) mutableCopy];
    h[@"Accept"] = @"text/html,application/xhtml+xml,*/*";
    [self ask:u main:a.targetFrame.isMainFrame headers:h then:^(BOOL cancel) { decide(cancel ? WKNavigationActionPolicyCancel : WKNavigationActionPolicyAllow); }];
}

- (void)webView:(WKWebView *)w didFinishNavigation:(WKNavigation *)n { event(self.ident, @"loaded", nil); }

- (void)webView:(WKWebView *)w didFailProvisionalNavigation:(WKNavigation *)n withError:(NSError *)e {
    if (e.code == NSURLErrorCancelled || e.code == 102) return; // 102：被我们自己拦下的
    NSString *s = e.code == NSURLErrorCannotFindHost || e.code == NSURLErrorDNSLookupFailed ? @"ERR_NAME_NOT_RESOLVED" : e.code == NSURLErrorCannotConnectToHost ? @"ERR_CONNECTION_REFUSED" : e.localizedDescription;
    event(self.ident, @"failed", s);
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w { event(self.ident, @"gone", nil); [Pages close:self.ident]; }

/// 和电脑版一样：片源网站的证书经常过期，这里只用来找视频地址
- (void)webView:(WKWebView *)w didReceiveAuthenticationChallenge:(NSURLAuthenticationChallenge *)c completionHandler:(void (^)(NSURLSessionAuthChallengeDisposition, NSURLCredential *))done {
    SecTrustRef t = c.protectionSpace.serverTrust;
    if (t) done(NSURLSessionAuthChallengeUseCredential, [NSURLCredential credentialForTrust:t]);
    else done(NSURLSessionAuthChallengePerformDefaultHandling, nil);
}

- (WKWebView *)webView:(WKWebView *)w createWebViewWithConfiguration:(WKWebViewConfiguration *)c forNavigationAction:(WKNavigationAction *)a windowFeatures:(WKWindowFeatures *)f { return nil; }
- (void)webView:(WKWebView *)w runJavaScriptAlertPanelWithMessage:(NSString *)m initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(void))done { done(); }
- (void)webView:(WKWebView *)w runJavaScriptConfirmPanelWithMessage:(NSString *)m initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(BOOL))done { done(NO); }
- (void)webView:(WKWebView *)w runJavaScriptTextInputPanelWithPrompt:(NSString *)m defaultText:(NSString *)t initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(NSString *))done { done(nil); }
- (void)webView:(WKWebView *)w requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)o initiatedByFrame:(WKFrameInfo *)f type:(WKMediaCaptureType)t decisionHandler:(void (^)(WKPermissionDecision))done { done(WKPermissionDecisionDeny); }

@end

@implementation Pages

+ (WKWebsiteDataStore *)store {
    if (!store) store = WKWebsiteDataStore.nonPersistentDataStore; // 和界面自己的分开，关掉程序就没了
    return store;
}

+ (void)open:(NSDictionary *)p {
    if (!pages) pages = [NSMutableDictionary dictionary];
    Page *x = [Page new];
    x.ident = p[@"id"];
    x.ua = p[@"ua"];
    WKWebViewConfiguration *c = [WKWebViewConfiguration new];
    c.websiteDataStore = self.store;
    c.allowsInlineMediaPlayback = YES;
    c.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    c.preferences.javaScriptCanOpenWindowsAutomatically = NO;
    c.defaultWebpagePreferences.preferredContentMode = WKContentModeMobile;
    [c.userContentController addUserScript:[[WKUserScript alloc] initWithSource:HOOK injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:NO]];
    [c.userContentController addScriptMessageHandler:x name:@"sniff"];
    // 放在界面底下：有大小、算「看得见」，网页里的播放器才会照常加载
    WKWebView *w = [[WKWebView alloc] initWithFrame:CGRectMake(0, 0, 1024, 640) configuration:c];
    w.navigationDelegate = x;
    w.UIDelegate = x;
    w.userInteractionEnabled = NO;
    w.accessibilityElementsHidden = YES;
    if (x.ua.length) w.customUserAgent = x.ua;
    x.web = w;
    pages[x.ident] = x;
    [Core.view.view insertSubview:w atIndex:0];
    NSURL *u = [NSURL URLWithString:p[@"url"]];
    if (!u) { event(x.ident, @"failed", @"地址不对"); return; }
    NSMutableURLRequest *r = [NSMutableURLRequest requestWithURL:u];
    [(NSDictionary *)p[@"headers"] enumerateKeysAndObjectsUsingBlock:^(NSString *k, NSString *v, BOOL *stop) { [r setValue:v forHTTPHeaderField:k]; }];
    [w loadRequest:r];
}

+ (void)eval:(NSDictionary *)p done:(Done)done {
    Page *x = pages[p[@"id"]];
    if (!x) { done(nil, nil); return; }
    [x.web evaluateJavaScript:p[@"code"] completionHandler:^(id r, NSError *e) { done(nil, nil); }];
}

+ (void)close:(NSNumber *)ident {
    Page *x = pages[ident];
    if (!x) return;
    [pages removeObjectForKey:ident];
    x.web.navigationDelegate = nil;
    x.web.UIDelegate = nil;
    [x.web.configuration.userContentController removeAllScriptMessageHandlers];
    [x.web stopLoading];
    [x.web loadHTMLString:@"" baseURL:nil]; // 里面放着的视频马上停掉
    [x.web removeFromSuperview];
}

+ (void)setCookie:(NSDictionary *)p done:(Done)done {
    NSURL *u = [NSURL URLWithString:p[@"url"] ?: @""];
    NSHTTPCookie *c = u.host ? [NSHTTPCookie cookieWithProperties:@{NSHTTPCookieName: p[@"name"] ?: @"", NSHTTPCookieValue: p[@"value"] ?: @"", NSHTTPCookieDomain: u.host, NSHTTPCookiePath: p[@"path"] ?: @"/"}] : nil;
    if (!c) { done(nil, nil); return; }
    [self.store.httpCookieStore setCookie:c completionHandler:^{ done(@YES, nil); }];
}

/// 自定义代理也用在隐藏网页上（iOS 17 起系统才给这个办法；跟随系统时网页组件自己会用系统的）
+ (void)setProxy:(NSDictionary *)p {
    if (@available(iOS 17.0, *)) {
        NSString *rules = p[@"proxyRules"];
        NSURLComponents *u = [rules isKindOfClass:NSString.class] ? [NSURLComponents componentsWithString:[rules containsString:@"://"] ? rules : [@"http://" stringByAppendingString:rules]] : nil;
        if (!u.host.length) { self.store.proxyConfigurations = @[]; return; }
        BOOL socks = [u.scheme hasPrefix:@"socks"];
        NSString *port = (u.port ?: (socks ? @1080 : @8080)).stringValue;
        nw_endpoint_t at = nw_endpoint_create_host(u.host.UTF8String, port.UTF8String);
        self.store.proxyConfigurations = @[socks ? nw_proxy_config_create_socksv5(at) : nw_proxy_config_create_http_connect(at, nil)];
    }
}

@end
