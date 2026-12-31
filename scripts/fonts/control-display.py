"""Build Control Display's original Russian outlines. Requires fonttools and brotli.

Run from the repository root. Coordinates are in thousandths of an em.
All masters share the same sequence of on-curve and control points.
"""
from pathlib import Path
from tempfile import TemporaryDirectory

from fontTools.designspaceLib import DesignSpaceDocument
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.otlLib.builder import buildStatTable
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.varLib import build
from fontTools.varLib.instancer import instantiateVariableFont

ALPHABET = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ'
FAMILY = 'Control Display'
OUTPUT = Path('src/desktop/assets/ControlDisplay-Cyrillic.woff2')


def draw(char, stroke):
    small = char.islower()
    letter = char.upper()
    h = 492 if small else 670
    t = stroke * (.96 if small else 1)
    b = t * (.79 if small else .84)
    # Make room for counters as stems grow, especially in stacked bowls.
    heavy = max(0, t - 135)
    if small and letter in 'АВЗЕЁЭ':
        b -= heavy * .32
    mid = h * .51
    widths = {
        'А': (526, 710), 'Б': (532, 610), 'В': (490, 605), 'Г': (405, 540),
        'Д': (603, 738), 'Е': (528, 564), 'Ё': (528, 564), 'Ж': (785, 958),
        'З': (495, 602), 'И': (515, 650), 'Й': (515, 650), 'К': (507, 637),
        'Л': (552, 674), 'М': (645, 806), 'Н': (496, 642), 'О': (550, 692),
        'П': (496, 632), 'Р': (537, 600), 'С': (524, 667), 'Т': (486, 646),
        'У': (537, 682), 'Ф': (714, 815), 'Х': (551, 697), 'Ц': (562, 710),
        'Ч': (481, 599), 'Ш': (734, 885), 'Щ': (802, 953), 'Ъ': (568, 704),
        'Ы': (669, 801), 'Ь': (475, 572), 'Э': (525, 657), 'Ю': (724, 872),
        'Я': (487, 603),
    }
    w = widths[letter][0 if small else 1] + (t - 90) * .42
    side = 52 if small else 57
    if letter in 'СОЗЭФ' or char in 'аеёб':
        side = 29
    if letter in 'ТХУДЛЖ' or char == 'А':
        side = 12
    if letter in 'МШЩДЫЖ':
        w += heavy * .67
    if letter == 'Ф':
        w += heavy * .58
    if char == 'ы':
        w += heavy * .52
    side -= min(side*.28, heavy*.16)
    pen = TTGlyphPen(None)

    # Each segment is an endpoint, optionally preceded by a quadratic control.
    # Keep all filled contours clockwise, including mirrored forms.
    def path(*points, hole=False, mirror=False):
        pts = [tuple(round(v if i % 2 else side + (w - v if mirror else v))
                     for i, v in enumerate(point)) for point in points]
        ends = [p[-2:] for p in pts]
        area = sum(x * y1 - y * x1 for (x, y), (x1, y1) in zip(ends, ends[1:] + ends[:1]))
        if (area > 0) != hole:
            pts = [ends[-1]] + [p[:-2] + prev for p, prev in zip(pts[:0:-1], ends[-2::-1])]
        pen.moveTo(pts[0])
        for p in pts[1:]:
            if len(p) == 2:
                pen.lineTo(p)
            else:
                pen.qCurveTo(p[:2], p[2:])
        pen.closePath()

    def box(x, y, right, top):
        path((x, y), (x, top), (right, top), (right, y))

    def oval(x, y, r, top, hole=False):
        cx, cy = (x+r)/2, (y+top)/2
        a, d = (r-x)*.163, (top-y)*.163
        path((x, cy), (x, top-d, x+a, top-d*.46), (x+2*a, top, cx, top),
             (r-2*a, top, r-a, top-d*.46), (r, top-d, r, cy),
             (r, y+d, r-a, y+d*.46), (r-2*a, y, cx, y),
             (x+2*a, y, x+a, y+d*.46), (x, y+d, x, cy), hole=hole)

    def ring(x, y, r, top, stem=t):
        oval(x, y, r, top)
        oval(x+stem, y+b, r-stem, top-b, True)

    def bowl(x, bottom, right, top, reverse=False):
        cy = (top+bottom)/2
        bar = min(b, (top-bottom-60)*.5)
        for inset in [False, True]:
            l = x + (t if inset else 0)
            r = right - (t if inset else 0)
            low = bottom + (bar if inset else 0)
            high = top - (bar if inset else 0)
            edge = x + (right-x)*(.53 if inset else .59)
            path((l, low), (l, high), (edge, high), (r, high, r, cy),
                 (r, low, edge, low), hole=inset, mirror=reverse)

    if letter in 'ГНЕЁП' and char not in 'её':
        box(0, 0, t, h)
        if letter != 'Н':
            box(0, h-b, w, h)
        if letter in 'НП':
            box(w-t, 0, w, h)
        if letter in 'НЕЁ':
            box(0, mid-b/2, w if letter == 'Н' else w*.94, mid+b/2)
        if letter in 'ЕЁ':
            box(0, 0, w, b)
    elif char == 'А':
        cap = w/2
        path((0, 0), (cap-t*.69, h), (cap+t*.69, h), (w, 0),
             (w-t*1.12, 0), (cap, h-t*.78), (t*1.12, 0))
        box(.205*w, .247*h, .795*w, .247*h+b)
    elif char == 'а':
        # Two-storey a, with a rising join at the right stem.
        path((22, h*.65), (30, h+10, w*.51, h+10), (w, h+10, w, h*.56),
             (w, 0), (w-t, 0), (w-t, h*.22), (w*.71, -10, .34*w, -10),
             (0, -10, 0, .26*h), (0, .51*h, .34*w, .54*h),
             (w-t, .61*h), (w-t, h+10-b, .51*w, h+10-b),
             (t+25, h+10-b, t+25, h*.65))
        path((w-t, .61*h-b*.86), (w-t, b-10, .39*w, b-10),
             (t, b-10, t, .27*h), (t, .51*h-b*.81, .39*w, .54*h-b*.81), hole=True)
    elif char == 'б':
        ring(0, -10, w, h-18)
        path((0, .47*h), (0, 648, .41*w, 665), (.75*w, 693),
             (w-45, 700, w-36, 732), (w-34, 732-b), (w-36, 700-b, .75*w, 693-b),
             (.41*w, 665-b), (t, 648-b, t*.78, .49*h))
    elif letter in 'БЬЪЫ':
        start = .19*w if letter == 'Ъ' else 0
        box(start, 0, start+t, h)
        if letter == 'Б':
            box(0, h-b, w*.95, h)
        if letter == 'Ъ':
            box(0, h-b, start+t, h)
        if letter == 'Ы':
            box(w-t, 0, w, h)
        right = min(w*.7, w-t-46) if letter == 'Ы' else w
        bowl(start, 0, right, h*.62)
    elif letter == 'В':
        bowl(0, mid-b*.48, w*.96, h)
        bowl(0, 0, w, mid+b*.48)
    elif letter in 'ДЛ':
        edge = 67 if letter == 'Д' else 0
        r = w-edge
        path((0, 0), (0, b), (w*.16, b, w*.185, h*.53),
             (w*.22, h), (r, h), (r, 0), (r-t, 0), (r-t, h-b),
             (w*.22+t*.88, h-b), (w*.185+t, h*.53), (w*.16+t, 0, 0, 0))
        if edge:
            box(0, 0, w, b)
            box(0, -126, t*.87, b)
            box(w-t*.87, -126, w, b)
    elif letter in 'ОЮФ':
        if letter == 'Ф':
            ring(0, 24 if small else 59, w, h-24 if small else h-59, t-heavy*.23)
            box((w-t)/2, -172 if small else -25, (w+t)/2, 683 if small else h+25)
        elif letter == 'Ю':
            box(0, 0, t, h)
            box(0, mid-b/2, w*.34, mid+b/2)
            ring(w*.255, -10, w, h+10)
        else:
            ring(0, -10, w, h+10)
    elif char in 'её':
        cx, top = w/2, h+10
        bar = h*.54 - b*.39
        lip = bar-51
        path((w, bar), (w, top, cx, top), (0, top, 0, h/2),
             (0, -10, cx, -10), (w*.94, -10, w, lip), (w-t, lip),
             (w-t-14, b*.78-10, cx, b*.78-10),
             (t, b*.78-10, t, bar))
        path((t, bar+b*.71), (t+9, top-b*.83, cx, top-b*.83),
             (w-t-7, top-b*.83, w-t, bar+b*.71), hole=True)
    elif letter in 'СЭ':
        # Continuous aperture, flat-cut terminals.
        top = h+10
        cx = .51*w
        cy = h/2
        upper = cy + h*.128
        lower = cy - h*.128
        path((w, upper), (w*.97, top, cx, top), (0, top, 0, cy),
             (0, -10, cx, -10), (w*.97, -10, w, lower),
             (w-t, lower), (w-t-12, b-10, cx, b-10),
             (t, b-10, t, cy), (t, top-b, cx, top-b),
             (w-t-12, top-b, w-t, upper), mirror=letter == 'Э')
        if letter == 'Э':
            box(w*.26, mid-b*.42, w-t*.8, mid+b*.42)
    elif letter in 'ИЙ':
        path((0, 0), (0, h), (t, h), (t, t*.98), (w-t*1.32, h),
             (w, h), (w, 0), (w-t, 0), (w-t, h-t*.98), (t*1.32, 0))
        if letter == 'Й':
            x, y = w/2, h+164
            path((x-155, y), (x-155, h+41, x, h+41), (x+155, h+41, x+155, y),
                 (x+155-t*.52, y), (x+155-t*.52, h+41+b*.53, x, h+41+b*.53),
                 (x-155+t*.52, h+41+b*.53, x-155+t*.52, y))
    elif letter in 'КЖ':
        x = 0 if letter == 'К' else (w-t)/2
        box(x, 0, x+t, h)
        elbow = x + (w-x)*.46
        for flip in range(1 if letter == 'К' else 2):
            path((x+t*.7, mid-b/2), (x+t*.7, mid+b/2),
                 (elbow, mid+b/2), (w-1.2*t, h), (w, h),
                 (elbow+t, mid), (w, 0), (w-1.24*t, 0),
                 (elbow, mid-b/2), mirror=flip)
    elif letter == 'М':
        path((0, 0), (0, h), (t*1.43, h), (w/2, t*1.1),
             (w-t*1.43, h), (w, h), (w, 0), (w-t, 0),
             (w-t, h-t*1.1), (w/2+t*.63, 0), (w/2-t*.63, 0),
             (t, h-t*1.1), (t, 0))
    elif char == 'р':
        box(0, -185, t, h)
        ring(t*.36, -10, w, h+10, t*.91)
    elif letter in 'РЯ':
        reverse = letter == 'Я'
        bowl(0, h*.377, w, h, reverse)
        box(w-t if reverse else 0, 0, w if reverse else t, h)
        if reverse:
            path((0, 0), (w*.31, .43*h), (w*.31+1.19*t, .43*h), (1.24*t, 0))
    elif letter == 'Т':
        box(0, h-b, w, h)
        box((w-t)/2, 0, (w+t)/2, h)
    elif letter == 'Х':
        for flip in [False, True]:
            path((0, 0), (w-1.28*t, h), (w, h), (1.28*t, 0), mirror=flip)
    elif char == 'у':
        # Continue the right diagonal through the join into a rounded tail.
        stem = t*1.08 - heavy*.29
        join = (w-stem)/2
        slope = join/h
        depth = 185
        tail = min(b, 128)
        end = w*.22
        path((0, h), (stem, h), (w/2, stem/(2*slope)), (w-stem, h), (w, h),
             (join+stem-slope*36, -36),
             (join+stem-slope*depth, -depth, end, -depth),
             (w*.075, -depth), (w*.075, tail-depth), (end, tail-depth),
             (join-slope*(depth-tail), tail-depth, join, 0))
    elif char == 'У':
        y = 0
        join = h*.23
        path((0, h), (t*1.14, h), (w*.5, join+b), (w-t*1.12, h), (w, h),
             (w*.52, join-31), (w*.41, y, w*.19, y), (w*.08, y),
             (w*.08, y+b), (w*.2, y+b), (w*.31, y+b, w*.39, join))
    elif letter in 'ШЩЦ':
        r = w if letter == 'Ш' else w-68
        for x in [0, r-t] + ([(r-t)/2] if letter != 'Ц' else []):
            box(x, 0, x+t, h)
        box(0, 0, w, b)
        if r < w:
            box(w-t*.89, -125, w, b)
    elif letter == 'Ч':
        box(w-t, 0, w, h)
        path((0, h), (t, h), (t, .66*h), (t, .35*h+b, .47*w, .35*h+b),
             (.7*w, .35*h+b, w-t*.7, .43*h+b), (w-t*.7, .43*h),
             (.67*w, .35*h, .43*w, .35*h), (0, .35*h, 0, .66*h))
    elif letter == 'З':
        path((0, h*.69), (8, h+10, w*.5, h+10), (w*.97, h+10, w*.97, h*.747),
             (w*.97, .553*h, .747*w, mid), (w, .465*h, w, .26*h),
             (w, -10, w*.49, -10), (0, -10, 0, .32*h), (t, .32*h),
             (t, b-10, w*.49, b-10), (w-t, b-10, w-t, .274*h),
             (w-t, mid-b*.39, w*.54, mid-b*.39), (.32*w, mid-b*.39),
             (.32*w, mid+b*.39), (.54*w, mid+b*.39),
             (.97*w-t, mid+b*.39, .97*w-t, .742*h),
             (.97*w-t, h+10-b, .5*w, h+10-b), (t+8, h+10-b, t, .66*h))
    else:
        raise ValueError(char)
    if letter == 'Ё':
        for x in [w*.31, w*.69]:
            radius = 23+t*.32
            box(x-radius, h+65, x+radius, h+65+radius*1.83)
    glyph = pen.glyph()
    glyph.recalcBounds(None)
    return glyph, (round(w+2*side), glyph.xMin)


def master(style, weight, stroke, directory):
    font = FontBuilder(1000, isTTF=True)
    cmap = {ord(c): 'uni%04X' % ord(c) for c in ALPHABET+ALPHABET.lower()}
    outlines = {'.notdef': TTGlyphPen(None).glyph()}
    metrics = {'.notdef': (500, 0)}
    for code, name in cmap.items():
        outlines[name], metrics[name] = draw(chr(code), stroke)
    font.setupGlyphOrder(list(outlines))
    font.setupCharacterMap(cmap)
    font.setupGlyf(outlines)
    font.setupHorizontalMetrics(metrics)
    font.setupHorizontalHeader(ascent=970, descent=-250)
    font.setupNameTable(dict(familyName=FAMILY, styleName=style,
                             fullName=FAMILY+' '+style, psName='ControlDisplay-'+style))
    font.setupOS2(sTypoAscender=970, sTypoDescender=-250, usWinAscent=970,
                  usWinDescent=250, usWeightClass=weight, sxHeight=492, sCapHeight=670)
    font.setupPost()
    filename = str(directory / (style+'.ttf'))
    font.save(filename)
    return filename


def generate(directory):
    doc = DesignSpaceDocument()
    doc.addAxisDescriptor(name='Weight', tag='wght', minimum=200, default=400, maximum=800)
    masters = [
        ('ExtraLight', 200, 31), ('Light', 300, 51), ('Regular', 400, 76),
        ('Medium', 500, 118), ('SemiBold', 600, 165), ('Bold', 700, 210),
        ('ExtraBold', 800, 224),
    ]
    for style, weight, stroke in masters:
        location = {'Weight': weight}
        doc.addSourceDescriptor(path=master(style, weight, stroke, directory),
                                name=style, location=location)
        doc.addInstanceDescriptor(familyName=FAMILY, styleName=style, location=location)
    variable, _, _ = build(doc)
    buildStatTable(variable, [dict(tag='wght', name='Weight', values=[
        dict(value=weight, name=style, flags=2 if weight == 400 else 0)
        for style, weight, _ in masters
    ])])
    for weight in range(200, 801, 50):
        instance = instantiateVariableFont(variable, {'wght': weight})
        assert set(instance.getBestCmap()) == set(map(ord, ALPHABET+ALPHABET.lower()))
        assert instance['OS/2'].usWeightClass == weight
    # Trim diagonal and overhanging pairs without tightening straight stems.
    pairs = {'АУ': -42, 'АТ': -52, 'ТА': -52, 'ТЛ': -35, 'То': -44,
             'Та': -42, 'Те': -44, 'Тя': -30, 'Ту': -26, 'Тс': -44,
             'ГА': -52, 'Го': -50, 'Га': -48, 'Ге': -50, 'Гу': -32,
             'УА': -42, 'Уо': -34, 'Уа': -36, 'Ус': -34, 'Уе': -34,
             'РА': -37, 'ЛТ': -18, 'Ко': -20, 'Ке': -20, 'ко': -14,
             'ке': -14, 'от': -13, 'то': -13, 'та': -14, 'ту': -12,
             'ро': -6, 'гу': -10, 'го': -12, 'га': -12, 'ху': -9}
    rules = [f'pos uni{ord(a):04X} uni{ord(b):04X} {value};'
             for (a, b), value in pairs.items()]
    addOpenTypeFeaturesFromString(variable, 'feature kern { ' + ' '.join(rules) + ' } kern;')
    variable.recalcTimestamp = False
    variable['head'].created = variable['head'].modified = 3881520000
    variable.flavor = 'woff2'
    variable.save(OUTPUT)


if __name__ == '__main__':
    with TemporaryDirectory() as temp:
        generate(Path(temp))
