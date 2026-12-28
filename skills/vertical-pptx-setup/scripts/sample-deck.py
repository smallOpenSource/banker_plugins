# 표본 덱 하나를 python-pptx 로 만들고 판을 찍는다. setup-check.sh 와 setup-check.ps1 이 부른다.
# 쓰기: python sample-deck.py <새 pptx 경로>   종료 3 은 깔려 있지 않거나 Python 이 3.9 미만(build_a4p.py 가 받지 않음)
import sys

if sys.version_info < (3, 9):
    print("python-pptx needs Python 3.9+ here (this is %d.%d)" % sys.version_info[:2])
    sys.exit(3)
try:
    import pptx
except ImportError as e:
    print("python-pptx not found (Python %d.%d: %s)" % (sys.version_info[0], sys.version_info[1], e))
    sys.exit(3)
deck = pptx.Presentation()
deck.slides.add_slide(deck.slide_layouts[0]).shapes.title.text = "ok"
deck.save(sys.argv[1])
print("python-pptx %s" % pptx.__version__)
