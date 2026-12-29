// 唯一的一个界面：一整块网页，内容由主程序提供
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface MainView : UIViewController
@property (nonatomic, readonly) WKWebView *web;
@property (nonatomic) BOOL lightBars; // 底下是浅色，状态栏的字用深色
- (void)load;
- (void)paint; // 主题换了：底色跟着换
- (void)showFatal:(NSString *)text;
- (void)run:(NSString *)js;
@end

NS_ASSUME_NONNULL_END
