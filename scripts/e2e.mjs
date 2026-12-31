/** Drives the editor with real mouse and keyboard events. Returns the number of failed checks. */
export async function check({ send, run, until, EXISTING }) {
  let failures = 0;
  const ok = (name, passed, detail = '') => {
    if (!passed) failures++;
    console.log(passed ? '✔' : '✖', name, passed ? '' : detail);
  };

  const MODAL = `document.querySelector('.venn-editor-modal')`;
  const opened = () => until(MODAL);
  const closed = () => until(`!${MODAL}`);
  const code = () => run(`return document.querySelector('.venn-side code').textContent`);
  const note = () => run(`return app.workspace.activeEditor.editor.getValue()`);
  const circles = () =>
    run(`return [...document.querySelectorAll('.venn-circle')].map((c) => ({ x: c.cx.baseVal.value, y: c.cy.baseVal.value, r: c.r.baseVal.value }))`);
  const show = async (file, mode) => {
    await run(`await app.workspace.activeLeaf.setViewState({ type: 'markdown', state: { file: '${file}', mode: '${mode}', source: false } })`);
    await until(`app.workspace.getActiveFile()?.path === '${file}'`);
  };
  const command = (line, ch) =>
    run(`app.workspace.activeEditor.editor.setCursor({ line: ${line}, ch: ${ch} }); app.commands.executeCommandById('mermaid-venn-editor:insert-or-edit')`);

  const mouse = (type, [x, y], clickCount = 1) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount });
  const toScreen = (x, y) =>
    run(`const p = new DOMPoint(${x}, ${y}).matrixTransform(document.querySelector('.venn-canvas svg').getScreenCTM()); return [p.x, p.y]`);
  const click = async (x, y) => {
    const at = await toScreen(x, y);
    await mouse('mousePressed', at);
    await mouse('mouseReleased', at);
  };
  const drag = async (x1, y1, x2, y2) => {
    const [a, b] = [await toScreen(x1, y1), await toScreen(x2, y2)];
    await mouse('mousePressed', a);
    for (let i = 1; i <= 5; i++) await mouse('mouseMoved', [a[0] + ((b[0] - a[0]) * i) / 5, a[1] + ((b[1] - a[1]) * i) / 5]);
    await mouse('mouseReleased', b);
  };
  const type = (text) => send('Input.insertText', { text });
  const KEYS = { Escape: 27, Enter: 13 };
  const press = async (key, modifiers = 0) => {
    const event = {
      key,
      code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
      windowsVirtualKeyCode: KEYS[key] ?? key.toUpperCase().charCodeAt(0),
      modifiers,
    };
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...event });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const MOD = process.platform === 'darwin' ? 4 : 2;
  const SHIFT = 8;

  const drawn = '.cm-lang-mermaid .pele-venn-set';
  const doubleClickDiagram = async () => {
    await until(`document.querySelector('${drawn}')`);
    const at = await run(`const r = document.querySelector('${drawn}').getBoundingClientRect(); return [r.x + 20, r.y + r.height / 2]`);
    for (const count of [1, 2]) {
      await mouse('mousePressed', at, count);
      await mouse('mouseReleased', at, count);
    }
    return opened();
  };

  await show('Existing.md', 'source');
  ok('a double click opens the diagram', await doubleClickDiagram());
  await press('Enter', MOD);
  await closed();
  ok('a save without edits leaves the note identical', (await note()) === EXISTING);

  await doubleClickDiagram();
  await press('c');
  await drag(330, 300, 540, 510);
  await type('インフラ');
  await press('Enter');
  await press('t');
  await click(434, 330);
  await type('認証');
  await press('Enter');
  const source = await code();
  ok('a drawn circle becomes a set with overlaps', /set C\["インフラ"\]:[\d.]+/.test(source) && /union A,C/.test(source), source);
  ok('text lands in the overlap', source.includes('union A,B,C["認証"]'), source);
  await press('z', MOD);
  ok('undo reverts the typed text', (await code()).includes('union A,B,C["Text"]'));
  await press('z', MOD);
  ok('a second undo removes the text', /union A,B,C:/.test(await code()));
  await press('z', MOD + SHIFT);
  await press('z', MOD + SHIFT);
  ok('redo restores the text', (await code()).includes('認証'));
  await run(`document.querySelector('.venn-panel input').focus()`);
  await send('Input.imeSetComposition', { text: 'か', selectionStart: 1, selectionEnd: 1 });
  await press('Escape');
  await press('Escape');
  ok('Escape during text composition keeps the editor open', await run(`return !!${MODAL}`));
  const composed = await code();
  await press('z', MOD);
  ok('undo waits for the end of text composition', (await code()) === composed);
  await send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  await run(`document.querySelector('.venn-canvas svg').focus()`);
  await press('Escape');
  ok('Escape keeps unsaved changes', await run(`return !!${MODAL}`));
  await press('Enter', MOD);
  ok('a save closes the editor', await closed());
  const saved = await note();
  const [before, after] = EXISTING.split(/venn-beta[\s\S]*?(?=```)/);
  ok('a save changes only the block', saved.startsWith(before) && saved.endsWith(after) && saved.includes('インフラ'), saved);

  await show('New.md', 'source');
  await command(0, 5);
  await opened();
  const [start] = await circles();
  await drag(start.x - 60, start.y, start.x + 20, start.y);
  const [moved] = await circles();
  ok('a drag moves a circle', Math.abs(moved.x - start.x - 80) < 1, JSON.stringify(moved));
  const edge = moved.r * Math.SQRT1_2;
  await drag(moved.x + edge, moved.y + edge, moved.x + edge + 20, moved.y + edge + 20);
  ok('the handle resizes a circle', (await circles())[0].r > moved.r + 20);
  await drag(moved.x + edge + 20, moved.y + edge + 20, 800, 560);
  const inside = await run(`const h = document.querySelector('.venn-handle'); return h.cx.baseVal.value < 800 && h.cy.baseVal.value < 560`);
  ok('the handle stays on the canvas', inside);
  await press('z', MOD);
  await press('Enter', MOD);
  await closed();
  ok('an insert keeps the paragraph', /^hello\n\n```mermaid\nvenn-beta\n[\s\S]*\n```\n/.test(await note()), await note());

  await command(4, 0);
  await opened();
  ok('the command edits the block at the cursor', await run(`return ${MODAL}.querySelector('.modal-title').textContent === 'Edit Venn diagram'`));
  const [a, b] = await circles();
  await press('t');
  await click((a.x + b.x) / 2, (a.y + b.y) / 2);
  await type('stray');
  await press('Enter');
  await drag(b.x + b.r * 0.7, b.y - b.r * 0.6, 790, 20);
  await press('Enter', MOD);
  ok('a save is refused while text has no region', (await until(`document.querySelector('.venn-text.is-stray')`)) && (await run(`return !!${MODAL}`)));
  await press('Escape');
  await press('Escape');
  ok('a second Escape discards the changes', await closed());

  const windowsNote = 'top\r\n\r\n```mermaid\r\nvenn-beta\r\n  set A\r\n  set B\r\n```\r\n';
  await run(`await app.vault.create('Windows.md', ${JSON.stringify(windowsNote)})`);
  await show('Windows.md', 'source');
  await run(`const leaf = app.workspace.getLeaf('split'); await leaf.setViewState({ type: 'markdown', active: true, state: { file: 'Windows.md', mode: 'preview' } })`);
  await until(`document.querySelector('.markdown-preview-view .venn-edit-button')`);
  await run(`document.querySelector('.markdown-preview-view .venn-edit-button').click()`);
  const windowsOpens = await opened();
  const windowsText = await run(`return await app.vault.adapter.read('Windows.md')`);
  ok('a CRLF note in two panes opens and keeps its line ends', windowsOpens && windowsText === windowsNote, JSON.stringify(windowsText));
  await press('Escape');
  await closed();
  await run(`app.workspace.activeLeaf.detach()`);

  await show('Existing.md', 'preview');
  await until(`document.querySelector('.markdown-preview-view .venn-edit-button')`);
  await run(`document.querySelector('.markdown-preview-view .venn-edit-button').click()`);
  ok('the Reading view button opens the diagram', await opened());
  await press('c');
  await click(120, 120);
  await type('Solo');
  await press('Enter', MOD);
  await closed();
  ok('a Reading view save reaches the file', (await run(`return await app.vault.adapter.read('Existing.md')`)).includes('["Solo"]'));

  const quoted = (lines) => lines.map((line) => `> ${line}\n`).join('');
  const twin = quoted(['```mermaid', 'venn-beta', '  set A["Twin"]:20', '  set B:12', '  union A,B:3', '```']);
  const above = 'intro\n\n' + quoted(['[!note] Callout', '```mermaid', 'flowchart LR', '  A --> B', '```']) + twin;
  const below = '\nafter\n';
  await run(`await app.vault.create('Callout.md', ${JSON.stringify(above + twin + below)})`);
  for (const [mode, root, x] of [['preview', '.markdown-reading-view', 80], ['source', '.cm-callout', 720]]) {
    await show('Callout.md', mode);
    const buttons = `document.querySelectorAll('${root} .venn-edit-button')`;
    const isOffered = await until(`${buttons}.length === 2 && document.querySelectorAll('${root} .pele-venn').length === 2`);
    ok(`each Venn diagram in a callout has a button (${mode})`, isOffered);
    if (!isOffered) continue;
    const at = await run(`${buttons}[1].scrollIntoView({ block: 'center' }); await sleep(300); const r = ${buttons}[1].getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`);
    await mouse('mousePressed', at);
    await mouse('mouseReleased', at);
    ok(`the button in a callout opens the diagram (${mode})`, await opened());
    await press('c');
    await click(x, 80);
    await type(`From ${mode}`);
    await press('Enter', MOD);
    await closed();
    const text = await (mode === 'source' ? note() : run(`return await app.vault.adapter.read('Callout.md')`));
    const block = text.slice(above.length, -below.length);
    const isIntact = text === above + block + below && /^(> .*\n)+$/.test(block);
    ok(`a save in a callout changes only that diagram (${mode})`, isIntact && block.includes(`["From ${mode}"]`), text);
  }

  console.log(failures ? `${failures} failed` : 'All checks passed');
  return failures;
}
