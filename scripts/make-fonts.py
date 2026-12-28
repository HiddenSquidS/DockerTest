"""
Writes the Cyrillic letters of src/app/fonts again, from the Sofia Sans packages in node_modules:

    pip install fonttools brotli && python3 scripts/make-fonts.py

Sofia Sans draws Cyrillic the Bulgarian way unless the text is marked as Russian, which Safari cannot do for a page
in another language. The files made here have the letters used in Macedonian (and Russian) as the normal ones.
"""
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

root = Path(__file__).parent.parent
for family in ("sofia-sans", "sofia-sans-condensed"):
    font = TTFont(root / f"node_modules/@fontsource-variable/{family}/files/{family}-cyrillic-wght-normal.woff2", recalcTimestamp=False)
    gsub = font["GSUB"].table
    cyrillic = next(s.Script for s in gsub.ScriptList.ScriptRecord if s.ScriptTag == "cyrl")
    russian = next(l.LangSys for l in cyrillic.LangSysRecord if l.LangSysTag == "RUS ")
    features = [gsub.FeatureList.FeatureRecord[i] for i in russian.FeatureIndex]
    [lookup] = [i for f in features if f.FeatureTag == "locl" for i in f.Feature.LookupListIndex]
    standard = {old: new for table in gsub.LookupList.Lookup[lookup].SubTable for old, new in table.mapping.items()}
    for table in font["cmap"].tables:
        table.cmap = {code: standard.get(glyph, glyph) for code, glyph in table.cmap.items()}

    # Leaves out the Bulgarian letters, which nothing refers to any more.
    options = subset.Options(layout_features=["ccmp", "kern", "mark", "mkmk"], name_IDs=["*"], notdef_outline=True, flavor="woff2")
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=font.getBestCmap())
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(root / f"src/app/fonts/{family}-macedonian.woff2")
