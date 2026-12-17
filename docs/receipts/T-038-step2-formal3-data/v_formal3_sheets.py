"""v_formal3_sheets.py: A/B comparison boards for formal change 3.  The marks are drawn on COPIES only; the readings come from the unmarked originals."""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(r'C:\Users\71034\AppData\Local\Temp\gencode\s2t2')
SHOTS = Path(r'D:\Q18_verify\unity\Q18_Unity\Assets\Art\Test\shots')
RAW = ROOT / 'F3_render' / 'raw'
OUT = ROOT / 'F3_sheets'
OUT.mkdir(exist_ok=True)
FONT = ImageFont.truetype(r'C:\Windows\Fonts\msyh.ttc', 22)
FONT_S = ImageFont.truetype(r'C:\Windows\Fonts\msyh.ttc', 18)


def A(n):
    return Image.open(SHOTS / ('T038s2fix1_%s.png' % n)).convert('RGB')


def B(n):
    return Image.open(RAW / ('F3_%s.png' % n)).convert('RGB')


def rear_board(name, title):
    c0, c1, r0, r1, k = 760, 1160, 440, 600, 4
    tiles = []
    for tag, img in (('A  纠偏①（正式 v10 基线 b19334f）', A(name)), ('B  正式修改③（候选提交 9795149）', B(name))):
        crop = img.crop((c0, r0, c1 + 1, r1 + 1)).resize(((c1 - c0 + 1) * k, (r1 - r0 + 1) * k), Image.NEAREST)
        d = ImageDraw.Draw(crop)
        X = lambda c: (c - c0) * k
        Y = lambda r: (r - r0) * k
        # the window (rows 504..576, left columns 790..835, right columns 1085..1130)
        d.rectangle([X(790), Y(504), X(836) - 1, Y(577) - 1], outline=(255, 255, 0), width=3)
        d.rectangle([X(1085), Y(504), X(1131) - 1, Y(577) - 1], outline=(255, 255, 0), width=3)
        # the columns around the slit: 835 (inside the left window) and 836 (outside) ; 1083 (outside) and 1084 (outside the right window)
        for c, col in ((835, (0, 255, 255)), (836, (255, 80, 80)), (1083, (255, 80, 80)), (1084, (0, 255, 255))):
            d.rectangle([X(c), Y(456) - 14, X(c + 1) - 1, Y(456) - 4], fill=col)
            d.rectangle([X(c), Y(600) - 24, X(c + 1) - 1, Y(600) - 14], fill=col)
        d.text((8, 4), tag, fill=(255, 255, 0), font=FONT)
        tiles.append(crop)
    w, h = tiles[0].size
    sheet = Image.new('RGB', (w, 2 * h + 70), (30, 30, 30))
    ImageDraw.Draw(sheet).text((12, 6), title, fill=(255, 255, 255), font=FONT)
    ImageDraw.Draw(sheet).text((12, 36), '黄框 = 原窗口 |y| 0.147–0.200、z 0.135–0.220（行 504..576，左列 790..835，右列 1085..1130）；青块 = 列 835/1084（原缝的一半）；红块 = 列 836/1083（残余 0.5 毫米缝）。4 倍放大，标记只画在副本上。', fill=(220, 220, 220), font=FONT_S)
    sheet.paste(tiles[0], (0, 64))
    sheet.paste(tiles[1], (0, 64 + h + 6))
    return sheet


rear_board('rear_deployed', '正后全展：窗口 A 左 24 / 右 0 → B 左 0 / 右 0（同机位 1920×1080 原图裁切）').save(OUT / 'f3_rear_deployed_AB.png')
rear_board('rear_pods_only', '正后只开侧箱：窗口 A 左 24 / 右 0 → B 左 0 / 右 0（同机位 1920×1080 原图裁切）').save(OUT / 'f3_rear_pods_only_AB.png')

# contact sheet: all five pairs at the same scale (0.5), A left / B right
pairs = ['rear_deployed', 'rear_pods_only', 'chase_pods_only', 'side_stowed', 'side_deployed']
k = 0.5
w, h = int(1920 * k), int(1080 * k)
sheet = Image.new('RGB', (2 * w + 30, 5 * (h + 44) + 60), (30, 30, 30))
d = ImageDraw.Draw(sheet)
d.text((12, 8), '五张必要图 A / B 同尺度对照（缩到 50%；A=纠偏①原图 T038s2fix1_*，B=候选提交 9795149 的干净副本渲染）', fill=(255, 255, 255), font=FONT)
diffs = {'rear_deployed': '差 68 px（只在列 835 和 1084）', 'rear_pods_only': '差 68 px（只在列 835 和 1084）', 'chase_pods_only': '差 0 px', 'side_stowed': '差 0 px', 'side_deployed': '差 0 px'}
for i, n in enumerate(pairs):
    y = 56 + i * (h + 44)
    d.text((12, y), '%s   B 对 A %s' % (n, diffs[n]), fill=(255, 255, 0), font=FONT_S)
    sheet.paste(A(n).resize((w, h), Image.LANCZOS), (10, y + 26))
    sheet.paste(B(n).resize((w, h), Image.LANCZOS), (w + 20, y + 26))
sheet.save(OUT / 'f3_five_pairs_AB.png')
print('done', sorted(p.name for p in OUT.iterdir()))
