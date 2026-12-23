from pathlib import Path
import math
import random
import struct
import wave

from PIL import Image, ImageDraw, ImageFont
from docx import Document
from openpyxl import Workbook


OUT = Path(__file__).resolve().parent.parent / "resources" / "demo-media"
OUT.mkdir(parents=True, exist_ok=True)

GREEN = "#173F36"
GREEN_2 = "#237867"
CREAM = "#F4F0E6"
PAPER = "#FBF8F0"
INK = "#18251F"
AMBER = "#D28A55"
GOLD = "#E4C27B"
BLUE = "#54739F"
ROSE = "#A55F70"

FONT_CANDIDATES = [
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/msyhbd.ttc",
    "C:/Windows/Fonts/simhei.ttf",
    "C:/Windows/Fonts/simsun.ttc",
    "C:/Windows/Fonts/segoeui.ttf",
]


def font(size, bold=False):
    candidates = ["C:/Windows/Fonts/msyhbd.ttc", "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simhei.ttf"] if bold else FONT_CANDIDATES
    for path in candidates:
        try:
            return ImageFont.truetype(path, size)
        except Exception:
            continue
    return ImageFont.load_default()


def rounded(draw, box, radius, fill, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def text(draw, xy, value, size, fill, bold=False, anchor="la"):
    draw.text(xy, value, font=font(size, bold), fill=fill, anchor=anchor)


def grain(img):
    # Soft paper grain overlay.
    overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
    px = overlay.load()
    rng = random.Random(8)
    for y in range(img.height):
        for x in range(img.width):
            if rng.random() < 0.065:
                a = rng.randint(4, 13)
                px[x, y] = (20, 32, 28, a)
    return Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")


def release_schedule():
    w, h = 1000, 620
    img = Image.new("RGB", (w, h), PAPER)
    d = ImageDraw.Draw(img)
    rounded(d, (42, 42, 226, 578), 26, GREEN)
    text(d, (70, 80), "SHIYU  /  RELEASE", 16, GOLD, True)
    text(d, (70, 142), "星云 2.0", 38, CREAM, True)
    text(d, (70, 198), "发布排期", 38, CREAM, True)
    d.line((70, 290, 198, 290), fill=GOLD, width=3)
    text(d, (70, 322), "发布候选", 18, "#C7D6CE")
    text(d, (70, 350), "灰度 · 正式发布", 18, "#C7D6CE")
    text(d, (70, 464), "12.23", 54, GOLD, True)
    text(d, (70, 528), "15:00 发布评审", 19, CREAM)
    text(d, (288, 76), "DECEMBER  /  2026", 17, GREEN_2, True)
    text(d, (288, 110), "从 RC2 到正式发布", 35, INK, True)
    line_y = 250
    d.line((326, line_y, 900, line_y), fill="#C9C2B4", width=4)
    nodes = [
        (342, "12.18", "SSO 联调", "已完成", GREEN_2),
        (530, "12.23", "RC2 评审", "今天 15:00", AMBER),
        (716, "12.30", "灰度发布", "待确认", BLUE),
        (900, "01.05", "种子客户", "待启动", ROSE),
    ]
    for i, (x, date, title, state, color) in enumerate(nodes):
        d.ellipse((x - 11, line_y - 11, x + 11, line_y + 11), fill=color, outline=PAPER, width=4)
        text(d, (x, 196), date, 25, INK, True, "mm")
        text(d, (x, 302), title, 20, INK, True, "ma" if i < 3 else "ra")
        text(d, (x, 340), state, 17, color, True, "ma" if i < 3 else "ra")
    rounded(d, (290, 410, 948, 550), 22, "#EEE8DB")
    text(d, (320, 438), "本周关键依赖", 18, GREEN_2, True)
    text(d, (320, 480), "企业版 SSO 接口联调顺延 2 天，需重新确认灰度窗口。", 21, INK)
    return grain(img)


def wireframe():
    w, h = 1000, 620
    img = Image.new("RGB", (w, h), "#F3EDE2")
    d = ImageDraw.Draw(img)
    text(d, (56, 46), "星云 2.0  /  WIREFRAME v3", 16, AMBER, True)
    text(d, (56, 78), "首次进入，让用户先看到「今天」", 34, INK, True)
    # phone 1
    rounded(d, (84, 160, 372, 574), 34, "#1E2D28")
    rounded(d, (98, 176, 358, 558), 24, PAPER)
    rounded(d, (132, 190, 324, 208), 9, "#1E2D28")
    text(d, (120, 230), "上午好，知夏", 20, INK, True)
    rounded(d, (118, 272, 338, 402), 18, GREEN)
    text(d, (136, 292), "今日简报", 16, GOLD, True)
    text(d, (136, 322), "3 分钟，", 24, CREAM, True)
    text(d, (136, 354), "看完重要消息。", 20, CREAM)
    for i, color in enumerate([GREEN_2, AMBER, BLUE]):
        rounded(d, (118, 420 + i * 40, 338, 448 + i * 40), 10, "#ECE7DB")
        d.ellipse((130, 428 + i * 40, 142, 440 + i * 40), fill=color)
        d.line((154, 434 + i * 40, 300 - i * 28, 434 + i * 40), fill="#BEB7A8", width=6)
    # phone 2
    rounded(d, (412, 160, 700, 574), 34, "#1E2D28")
    rounded(d, (426, 176, 686, 558), 24, PAPER)
    rounded(d, (460, 190, 652, 208), 9, "#1E2D28")
    text(d, (448, 230), "周期总结", 20, INK, True)
    for i, label in enumerate(["日", "周", "月", "年"]):
        rounded(d, (448 + i * 56, 272, 494 + i * 56, 308), 10, GREEN if i == 1 else "#ECE7DB")
        text(d, (471 + i * 56, 290), label, 16, CREAM if i == 1 else INK, anchor="mm")
    rounded(d, (448, 332, 664, 418), 16, "#E6EFE9")
    text(d, (464, 348), "本周主线", 14, GREEN_2, True)
    text(d, (464, 374), "设计定稿，RC2 回归通过", 18, INK, True)
    for i in range(3):
        rounded(d, (448, 436 + i * 36, 664, 458 + i * 36), 9, "#F0ECE2")
        d.ellipse((458, 443 + i * 36, 468, 453 + i * 36), fill=[GREEN_2, AMBER, BLUE][i])
        d.line((480, 448 + i * 36, 610 - i * 20, 448 + i * 36), fill="#BEB7A8", width=5)
    # notes
    text(d, (754, 168), "设计说明", 24, INK, True)
    notes = [
        ("01", "首屏先给结论", "把「今日简报」放第一屏，\n不必一进来就面对长列表。"),
        ("02", "周期切换可预期", "日 / 周 / 月 / 年 + 自定义，\n在同一画布里完成时间旅行。"),
        ("03", "每个结论可追溯", "点击来源，回到原始消息，\n让总结不止是一句漂亮话。"),
    ]
    for i, (n, title, body) in enumerate(notes):
        y = 230 + i * 116
        text(d, (754, y), n, 17, AMBER, True)
        text(d, (792, y - 3), title, 21, INK, True)
        d.multiline_text((792, y + 32), body, font=font(16), fill="#657168", spacing=7)
    return grain(img)


def release_poster():
    w, h = 1000, 620
    img = Image.new("RGB", (w, h), GREEN)
    d = ImageDraw.Draw(img)
    # concentric orbit / star
    cx, cy = 800, 260
    for r, alpha in [(212, "#214B41"), (164, "#28594D"), (116, "#316A5B")]:
        d.ellipse((cx - r, cy - r, cx + r, cy + r), outline=alpha, width=2)
    d.polygon([(cx, cy - 94), (cx + 24, cy - 26), (cx + 94, cy), (cx + 24, cy + 26), (cx, cy + 94), (cx - 24, cy + 26), (cx - 94, cy), (cx - 24, cy - 26)], fill=GOLD)
    d.ellipse((cx - 11, cy - 11, cx + 11, cy + 11), fill=GREEN)
    rounded(d, (60, 58, 152, 88), 15, "#2A5C50")
    text(d, (106, 73), "星云 2.0", 17, CREAM, True, "mm")
    text(d, (58, 154), "把每天的对话，", 64, CREAM, True)
    text(d, (58, 238), "变成看得见的进展。", 64, CREAM, True)
    d.line((62, 356, 190, 356), fill=GOLD, width=4)
    text(d, (62, 392), "本地优先  ·  逐会话上下文  ·  周期洞察", 24, "#BFD3C8")
    text(d, (62, 512), "RELEASE CANDIDATE 2", 19, GOLD, True)
    text(d, (62, 548), "2026.12.23", 26, CREAM, True)
    return grain(img)


def hiking():
    w, h = 1000, 620
    img = Image.new("RGB", (w, h), "#DDE9EC")
    d = ImageDraw.Draw(img)
    # sun
    d.ellipse((760, 64, 864, 168), fill="#F3D28A")
    # mountains layers
    d.polygon([(0, 480), (160, 270), (290, 410), (470, 160), (660, 430), (800, 290), (1000, 500), (1000, 620), (0, 620)], fill="#93B3AC")
    d.polygon([(0, 520), (180, 380), (350, 480), (520, 320), (700, 490), (860, 330), (1000, 430), (1000, 620), (0, 620)], fill="#5B837A")
    d.polygon([(0, 560), (210, 460), (430, 550), (640, 450), (830, 530), (1000, 490), (1000, 620), (0, 620)], fill="#2B564B")
    # path
    d.polygon([(440, 620), (520, 552), (474, 520), (610, 474), (568, 450), (686, 430), (660, 442), (616, 476), (656, 502), (560, 552), (600, 620)], fill="#E5D8B6")
    rounded(d, (46, 46, 350, 152), 24, "#FBF8F0")
    text(d, (70, 64), "WEEKEND  /  HANGZHOU", 15, "#4B7A6C", True)
    text(d, (70, 96), "径山古道 · 周六晴", 27, INK, True)
    rounded(d, (54, 520, 326, 578), 18, "#173F36")
    text(d, (80, 540), "全程 6 km   ·   约 3 小时", 19, CREAM, True)
    text(d, (28, 588), "唐可  ·  周末小分队", 15, "#E4EFEA")
    return grain(img)


def architecture():
    w, h = 1000, 620
    img = Image.new("RGB", (w, h), PAPER)
    d = ImageDraw.Draw(img)
    text(d, (52, 44), "SYSTEM  /  LOCAL-FIRST  ARCHITECTURE", 16, GREEN_2, True)
    text(d, (52, 78), "每个人的对话，都该有一份自己的上下文", 32, INK, True)
    boxes = [
        (54, 188, 228, 320, "#E7EFE9", "01", "导入 / 导出", "QQ · 微信 · ChatLab"),
        (272, 188, 446, 320, "#F3E8DC", "02", "本地归档", "文本 · 图片 · 语音 · 文件"),
        (490, 188, 664, 320, "#E6EBF4", "03", "逐会话记忆", "滚动摘要 + 事实 + 主题"),
        (708, 188, 946, 320, "#173F36", "04", "周期洞察", "日 / 周 / 月 / 年 / 自定义"),
    ]
    for i, (x1, y1, x2, y2, color, n, title, sub) in enumerate(boxes):
        rounded(d, (x1, y1, x2, y2), 22, color)
        light = color == "#173F36"
        text(d, (x1 + 20, y1 + 20), n, 15, GOLD if light else GREEN_2, True)
        text(d, (x1 + 20, y1 + 48), title, 23, CREAM if light else INK, True)
        text(d, (x1 + 20, y1 + 88), sub, 15, "#C7D7CE" if light else "#66736A")
        if i < 3:
            d.line((x2 + 7, (y1 + y2) // 2, x2 + 36, (y1 + y2) // 2), fill="#ACA89B", width=3)
            d.polygon([(x2 + 36, (y1 + y2) // 2), (x2 + 26, (y1 + y2) // 2 - 6), (x2 + 26, (y1 + y2) // 2 + 6)], fill="#ACA89B")
    rounded(d, (54, 374, 946, 562), 22, "#EEE9DD")
    text(d, (82, 402), "两条数据流", 20, INK, True)
    text(d, (82, 444), "默认：所有解析、检索、存储都在本机完成。", 21, "#37463F")
    text(d, (82, 486), "仅当用户主动点击总结 / 提问时，相关文本片段才发送至用户配置的 DeepSeek。", 18, "#56645C")
    for i, label in enumerate(["本地优先", "可追溯", "增量更新", "隐私可控"]):
        rounded(d, (82 + i * 142, 520, 208 + i * 142, 550), 15, "#D6E4DA")
        text(d, (145 + i * 142, 535), label, 15, GREEN, True, "mm")
    return grain(img)


def sticker_thanks():
    img = Image.new("RGBA", (400, 400), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    rounded(d, (34, 58, 366, 294), 94, "#F4C46F", "#1C3B33", 7)
    d.polygon([(120, 282), (154, 282), (124, 348)], fill="#F4C46F", outline="#1C3B33")
    # cover the inner triangle seam
    d.polygon([(130, 280), (154, 280), (132, 322)], fill="#F4C46F")
    text(d, (200, 155), "辛苦啦！", 62, "#1C3B33", True, "mm")
    text(d, (200, 225), "喝杯咖啡再继续", 26, "#4B5C48", False, "mm")
    d.ellipse((278, 38, 342, 102), fill="#237867", outline="#F4C46F", width=5)
    text(d, (310, 69), "赞", 28, CREAM, True, "mm")
    # small sparks
    for x, y in [(76, 36), (56, 66), (350, 310)]:
        d.line((x - 8, y, x + 8, y), fill="#D28A55", width=4)
        d.line((x, y - 8, x, y + 8), fill="#D28A55", width=4)
    return img


def make_wave(name, seconds, base, notes):
    sr = 22050
    path = OUT / name
    with wave.open(str(path), "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(sr)
        frames = bytearray()
        per = seconds / len(notes)
        for i in range(int(seconds * sr)):
            t = i / sr
            idx = min(len(notes) - 1, int(t / per))
            freq = notes[idx] * base
            env = math.sin(math.pi * ((t % per) / per)) ** 0.7
            sample = int(7000 * env * (0.65 * math.sin(2 * math.pi * freq * t) + 0.25 * math.sin(2 * math.pi * freq * 2 * t)))
            frames += struct.pack("<h", max(-32768, min(32767, sample)))
        f.writeframes(frames)


def documents():
    wb = Workbook()
    ws = wb.active
    ws.title = "发布检查清单"
    ws.append(["事项", "负责人", "状态", "截止时间", "备注"])
    rows = [
        ("RC2 打包与回归", "陈屿", "已完成", "12月22日", "P0/P1 清零"),
        ("视觉稿与海报定稿", "许妍", "已完成", "12月23日", "已同步共享盘"),
        ("发布评审材料", "周然", "进行中", "12月23日 11:00", "更新 SSO 议程"),
        ("企业版 SSO 接口联调", "王工", "阻塞", "延期中", "需确认新的灰度窗口"),
        ("帮助中心文案", "周然", "进行中", "12月23日 11:00", "剩余两处"),
        ("灰度回滚脚本与监控看板", "陈屿", "进行中", "12月23日 15:00", "评审前走查一遍"),
    ]
    for row in rows:
        ws.append(row)
    for col, width in zip("ABCDE", [28, 14, 12, 18, 40]):
        ws.column_dimensions[col].width = width
    wb.save(OUT / "星云2.0_发布检查清单.xlsx")

    doc = Document()
    doc.add_heading("星云 2.0 用户访谈纪要", 0)
    doc.add_paragraph("时间：2026 年 7 月 18 日  ·  受访者：6 位高频 IM 用户")
    doc.add_heading("三个最重要的发现", level=1)
    for text_value in [
        "用户最担心的不是「总结得不够好」，而是「聊天记录会不会丢」。本地归档是信任的起点。",
        "工作沟通横跨微信与 QQ，@ 和群聊里的承诺最容易漏掉，需要自动整理成可追踪的负责人和截止时间。",
        "用户希望回顾是「有证据的」：每一个结论都能点回原始消息，而不是只给一段漂亮的总结。",
    ]:
        doc.add_paragraph(text_value, style="List Bullet")
    doc.add_heading("下一步", level=1)
    doc.add_paragraph("将「本地归档 + 可追溯总结」作为星云 2.0 的核心价值主张，并在内测中验证留存。")
    doc.save(OUT / "用户访谈纪要_0718.docx")

    (OUT / "发布评审议程.md").write_text(
        "# 星云 2.0 发布评审议程\n\n时间：12 月 23 日 15:00\n\n1. RC2 回归结论与遗留问题\n2. 设计定稿与帮助中心文案\n3. 企业版 SSO 联调依赖与决策\n4. 灰度窗口、回滚预案与监控看板\n5. 第二批种子客户招募节奏\n",
        encoding="utf-8",
    )


if __name__ == "__main__":
    release_schedule().save(OUT / "release-schedule.png")
    wireframe().save(OUT / "wireframe.png")
    release_poster().save(OUT / "release-poster.png")
    hiking().save(OUT / "hiking.png")
    architecture().save(OUT / "architecture.png")
    sticker_thanks().save(OUT / "sticker-thanks.png")
    make_wave("voice-tangke.wav", 4.2, 1.0, [1.0, 1.12, 1.26, 1.12, 1.0, 0.89])
    make_wave("voice-chenyu.wav", 3.4, 0.9, [1.0, 1.19, 1.33, 1.19, 1.0])
    make_wave("voice-zhou.wav", 3.8, 1.0, [0.89, 1.0, 1.12, 1.26, 1.12, 1.0])
    documents()
    print("Generated demo media in", OUT)
    for p in sorted(OUT.iterdir()):
        print(p.name, p.stat().st_size)
