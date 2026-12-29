// 系统这一侧的公共部分：和主程序（Node）通话，以及主程序要系统做的各种小事
#import <UIKit/UIKit.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

typedef void (^Done)(id _Nullable result, NSString *_Nullable error);

@class MainView;

@interface Core : NSObject
@property (class, nonatomic, readonly) BOOL testing; // 只在自动测试时为真（环境变量 EPHEMERA_TEST）
@property (class, nonatomic, nullable, weak) MainView *view;
@property (class, nonatomic, nullable, readonly) NSURL *url; // 界面的地址；主程序准备好以后才有
@property (class, nonatomic, nullable, readonly) NSString *token;

/// 自动测试时把系统这一侧发生的事记到 node.log；平时什么也不做
+ (void)trace:(NSString *)text;
/// 起主程序（只起一次）
+ (void)start;
/// 告诉主程序一件事，不等回复
+ (void)notify:(NSString *)name with:(nullable NSDictionary *)params;
/// 问主程序一件事；到时间没回就按 nil 回来。回调在主线程
+ (void)ask:(NSString *)name with:(NSDictionary *)params timeout:(NSTimeInterval)seconds done:(void (^)(id _Nullable))done;

/// 设置里选的明暗：system、light、dark
+ (NSString *)theme;
+ (BOOL)systemDark;
+ (BOOL)dark;
+ (UIColor *)page; // 和主题一样的底色

/// 还有事没做完（下载、联动、投屏）
+ (BOOL)busy;
@end

NS_ASSUME_NONNULL_END
