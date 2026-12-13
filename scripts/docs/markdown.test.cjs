const test=require('node:test');
const assert=require('node:assert/strict');
const {links,anchors,slug}=require('./markdown.cjs');
test('collects inline links, images and quoted HTML attributes with line numbers',()=>{
  assert.deepEqual(links('[Guide](guide.md)\n![Diagram](assets/diagram.svg)\n<img src="logo.png">'),[
    {target:'guide.md',line:1},{target:'assets/diagram.svg',line:2},{target:'logo.png',line:3}
  ]);
});
test('fenced and inline code examples are not live links',()=>{
  assert.deepEqual(links('```md\n[x](not-a-link.md)\n```\n`[x](also-code.md)`\n[y](guide.md)'),[{target:'guide.md',line:5}]);
});
test('tilde fences are supported and shorter closing fences do not end blocks',()=>{
  assert.deepEqual(links('~~~~\n~~~\n[x](hidden.md)\n~~~~\n[x](shown.md)'),[{target:'shown.md',line:5}]);
});
test('heading anchors account for case, punctuation, repeated headings and Unicode',()=>{
  assert.equal(slug('Data & privacy'),'data--privacy');
  assert.deepEqual([...anchors('# Hello!\n## Hello!\n## Café\n<a id="custom"></a>')],['hello','hello-1','café','custom']);
});
test('linked heading text generates a readable anchor',()=>{
  assert.deepEqual([...anchors('## [Getting started](guide.md)')],['getting-started']);
});
