// 嗅探用的隐藏网页：打开片源的网页，把它要的每个地址交给主程序辨认
#import "Core.h"

NS_ASSUME_NONNULL_BEGIN

@interface Pages : NSObject
+ (void)open:(NSDictionary *)p;
+ (void)eval:(NSDictionary *)p done:(Done)done;
+ (void)close:(NSNumber *)ident;
+ (void)setCookie:(NSDictionary *)p done:(Done)done;
+ (void)setProxy:(NSDictionary *)p;
@end

NS_ASSUME_NONNULL_END
