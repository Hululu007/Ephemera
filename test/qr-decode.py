# 测试用：看一张截图里的二维码能不能被识别出来（微信的识别引擎和 OpenCV 自带的各试一遍；原样、反色各试一遍）
# 用法：python3 -I test/qr-decode.py 图片.png   输出一行 JSON：[[哪个引擎-原样还是反色, 识别出来的内容], ...]
import json
import sys

try:
    import cv2
except Exception:
    print('null')
    sys.exit(0)

img = cv2.imread(sys.argv[1])
out = []


def attempt(im, tag):
    try:
        found, _ = cv2.wechat_qrcode_WeChatQRCode().detectAndDecode(im)
        for text in found:
            out.append(['wechat-' + tag, text])
    except Exception:
        pass
    try:
        text, _, _ = cv2.QRCodeDetector().detectAndDecode(im)
        if text:
            out.append(['opencv-' + tag, text])
    except Exception:
        pass


# 放大一些，接近手机凑近屏幕拍到的大小
big = cv2.resize(img, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
attempt(big, 'asis')
attempt(255 - big, 'inverted')
print(json.dumps(out, ensure_ascii=False))
