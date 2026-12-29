// 选文件、把视频交给别的播放器、在「文件」里显示
#import "Core.h"

NS_ASSUME_NONNULL_BEGIN

@interface Files : NSObject
+ (void)pickFolder:(BOOL)folder many:(BOOL)many done:(Done)done;
+ (void)play:(NSString *)src title:(nullable NSString *)title done:(Done)done;
+ (void)show:(NSString *)file;
@end

NS_ASSUME_NONNULL_END
