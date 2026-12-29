# 표본 덱 하나를 python-pptx 로 만들고 판을 찍는다. setup-check.sh 와 setup-check.ps1 이 부른다.
# 쓰기: python sample-deck.py <새 pptx 경로>   못 만들면 까닭을 `@py <low|none|deck> <Python 판> <오류>` 한 줄로 냄
# 종료 3 은 Python 이 3.9 미만(low. build_a4p.py 가 받지 않음)이거나 pptx 모듈이 없음(none), 1 은 모듈은 있으나 덱을 만들지 못함(deck)
import sys

VERSION = "%d.%d.%d" % sys.version_info[:3]
if sys.version_info < (3, 9):
    print("@py low " + VERSION)
    sys.exit(3)
sys.stdout.reconfigure(errors="backslashreplace")
try:
    import pptx

    deck = pptx.Presentation()
    deck.slides.add_slide(deck.slide_layouts[0]).shapes.title.text = "ok"
    deck.save(sys.argv[1])
except Exception as e:
    gone = isinstance(e, ModuleNotFoundError) and e.name == "pptx"
    print("@py %s %s %s: %s" % ("none" if gone else "deck", VERSION, type(e).__name__, " ".join(str(e).split())[:160]))
    sys.exit(3 if gone else 1)
print("python-pptx %s" % pptx.__version__)
