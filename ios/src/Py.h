// 自带的 Python：运行 Python 爬虫
#import "Core.h"

NS_ASSUME_NONNULL_BEGIN

@interface Py : NSObject
+ (void)start:(NSDictionary *)p done:(Done)done;
+ (void)stop:(NSString *)ident;
@end

NS_ASSUME_NONNULL_END
