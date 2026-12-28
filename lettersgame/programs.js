// Every kind of material is a program for the graphics card, and a browser needs up to a second to make one. The engine asks for more than a
// hundred of them before there's anything to see, waits for one after another, and then draws with a third of them. So here:
// - The ones a start really draws with are made while the game still loads. The page knows them from the last time somebody wrote them
//   down (programs.json, see tools/programs.gd).
// - The engine never waits. What it asks about a program is answered from the text of its shaders, and what it tells one is written down.
// - A program is only made, or handed over, when something is drawn with it for the first time. Then it hears all that. Most never are.
// One that isn't on the list is made the moment it's drawn with, so an old list only costs time.
(() => {
	const P = window.WebGL2RenderingContext?.prototype;
	const me = window.programs = { begin: async () => {}, walks: async () => {}, say: () => 'none', list: () => '' };
	const note = { get: () => { try { return localStorage.getItem('programs'); } catch { return null; } }, set: (what) => { try { localStorage.setItem('programs', what); } catch { /* a private window */ } } };
	const off = () => Date.now() - (/^off (\d+)$/.exec(note.get())?.[1] ?? 0) < 7 * 24 * 3600 * 1000;      // something went wrong here not long ago, so the browser does it all itself
	if (!P || off()) return;
	const real = {}, own = {};     // what the browser itself does, some browsers may keep a part of it one step further up
	for (let from = P; from && from !== Object.prototype; from = Object.getPrototypeOf(from)) for (const [f, how] of Object.entries(Object.getOwnPropertyDescriptors(from))) own[f] ??= how;
	for (const f in own) if (typeof own[f].value === 'function') real[f] = own[f].value;
	let g, file;                   // what it's all drawn with, and the list
	const texts = [], numbers = new Map();   // the short text of every shader by its number, and its number by its text
	const ready = new Map();       // the name of a program -> all of them that are made or being made, and nobody has drawn with yet
	const drawn = [];              // [name, program, did somebody walk already], everything something was drawn with
	let wants;                     // the program the engine draws with next, when that's one that isn't made yet
	let asked = 0, taken = 0, wrong = 0, walking = false;
	const name = (vertex, fragment, feedback) => [vertex, fragment, feedback ?? ''].join();
	const number = (text) => { if (!numbers.has(text)) numbers.set(text, texts.push(text) - 1); return numbers.get(text); };

	// A shader without everything its #ifdefs leave out: the same program with a sixth of the text. Whatever this doesn't understand stays
	// as it is. Shaders are mostly the same lines, so every line is only looked at once.
	const seen = new Map(), sums = new Map();
	const look = (long) => {
		if (!seen.has(long)) {
			const line = long.replace(/\/\/.*/, '').replace(/\s+/g, ' ').trim();
			seen.set(long, [line, .../^# ?(\w+) ?(.*)$/.exec(line)?.slice(1) ?? []]);
		}
		return seen.get(long);
	};
	const shorten = (text) => {
		const defined = new Map(), out = [], inside = [], is = (what) => /^(GL_|__)/.test(what) ? undefined : defined.has(what);
		// inside: every #if around a line, {on: does it count, was: did a part of it count already, kept: nobody knows here, so all of it stays}
		const truth = (what) => {      // of a condition, undefined when it can't be known here
			let sum = '';
			for (let rest = what.trim(), m; rest; rest = rest.slice(m[0].length).trim()) {
				m = /^defined ?\( ?(\w+) ?\)|^defined (\w+)|^(&&|\|\||[=!<>]=|[!<>()])|^(\d+)(?!\w)|^(\w+)/.exec(rest);
				if (!m) return undefined;
				const what = m[1] ?? m[2] ?? m[5];
				if (/^(GL_|__)/.test(what)) return undefined;      // the browser knows those
				if (m[5] && !/^\d+$/.test(defined.get(what))) return undefined;
				sum += m[5] ? defined.get(what) : what ? +defined.has(what) : m[0];
			}
			if (!sums.has(sum)) try { sums.set(sum, Boolean(Function(`return ${sum}`)())); } catch { sums.set(sum, undefined); }
			return sums.get(sum);
		};
		let counts = true;
		for (const long of text.replace(/\/\*[^]*?\*\//g, ' ').split('\n')) {
			if (!counts && !long.includes('#')) continue;
			const [line, word, rest] = look(long), last = inside.at(-1);
			if (!word) { if (counts && line) out.push(line); continue; }
			if (word === 'if' || word === 'ifdef' || word === 'ifndef') {
				const yes = !counts ? false : word === 'if' ? truth(rest) : is(rest), on = word === 'ifndef' && yes !== undefined && counts ? !yes : yes;
				if (on === undefined) out.push(line);
				inside.push(on === undefined ? { on: true, kept: true } : { on, was: on || !counts });
			} else if (word === 'else' || word === 'elif' || word === 'endif') {
				if (last.kept) out.push(line);
				if (word === 'endif') inside.pop();
				else if (!last.kept) {
					last.on = !last.was && (word === 'else' || truth(rest));
					if (last.on === undefined) return text;
					last.was ||= last.on;
				}
			} else if (counts) {
				const [, what, value] = (word === 'define' || word === 'undef') && /^(\w+) ?(.*)$/.exec(rest) || [];
				if (what && inside.some((one) => one.kept)) return text;
				if (word === 'define') defined.set(what, value); else if (what) defined.delete(what);
				out.push(line);
			}
			counts = inside.every((one) => one.on);
		}
		return inside.length ? text : out.join('\n') + '\n';
	};

	// What a short shader says it has: {uniforms: [[name, size]], blocks: [name], places: [name]}. null when there's something in it that this can't read.
	const kept = [];
	const has = (i) => kept[i] !== undefined ? kept[i] : kept[i] = (() => {
		const text = texts[i], long = (n) => +(/^\d+$/.test(n) ? n : new RegExp(`^#define ${n} (\\d+)u?$`, 'm').exec(text)?.[1] ?? NaN);
		const uniforms = [...text.matchAll(/\buniform (?:(?:low|medium|high)p )?(?:float|int|uint|bool|[iub]?vec\d|mat\d(?:x\d)?|[iu]?sampler\w+) (\w+) ?(?:\[ ?(\w+) ?\])? ?;/g)].map(([, what, size]) => [what, size ? long(size) : 0]);
		const blocks = [...text.matchAll(/\buniform (\w+)\s*\{/g)].map(([, what]) => what);
		if (uniforms.length + blocks.length !== [...text.matchAll(/\buniform\b/g)].length || uniforms.some(([, size]) => isNaN(size))) return null;
		return { uniforms, blocks, places: [...text.matchAll(/^attribute \w+ (\w+);/gm)].map(([, what]) => what) };
	})();

	const shaders = [];
	const shader = (kind, i) => {
		if (!shaders[i]) { shaders[i] = real.createShader.call(g, kind); real.shaderSource.call(g, shaders[i], texts[i]); real.compileShader.call(g, shaders[i]); }
		return shaders[i];
	};
	const make = (vertex, fragment, feedback) => {
		const program = real.createProgram.call(g);
		real.attachShader.call(g, program, shader(g.VERTEX_SHADER, vertex));
		real.attachShader.call(g, program, shader(g.FRAGMENT_SHADER, fragment));
		has(vertex)?.places.forEach((what, i) => real.bindAttribLocation.call(g, program, i, what));      // so nobody has to ask where they ended up
		if (feedback) { const [mode, ...names] = feedback.split(' '); real.transformFeedbackVaryings.call(g, program, names, +mode); }
		real.linkProgram.call(g, program);
		return program;
	};
	const made = (program) => {
		if (!program.made) {
			program.made = ready.get(program.which)?.shift();
			if (program.made) taken++; else program.made = make(...program.numbers, program.feedback);
		}
		return program.made;
	};

	// The engine prepares every material once more with all kinds of lamps and fog in it, and nothing in this game has those.
	const LAMPS = ['LIGHTMAP', 'LIGHT_DIRECTIONAL', 'LIGHT_OMNI', 'LIGHT_SPOT', 'LIGHT_AREA', 'FOG'].map((kind) => `#define DISABLE_${kind}\n`);
	P.shaderSource = function (shader, text) {
		if (text.includes('#define BASE_PASS\n') && !LAMPS.some((lamp) => text.includes(lamp))) text = text.replace('#define BASE_PASS\n', `${LAMPS.join('')}#define BASE_PASS\n`);
		try { text = shorten(text); } catch { /* the long one does as well */ }
		shader.number = number(text);
	};
	P.compileShader = () => {};
	P.getShaderParameter = function (shader, what) { return what === this.COMPILE_STATUS ? true : real.getShaderParameter.call(this, shader, what); };
	P.attachShader = function (program, shader) { (program.numbers ??= [])[real.getShaderParameter.call(this, shader, this.SHADER_TYPE) === this.VERTEX_SHADER ? 0 : 1] = shader.number; };
	P.transformFeedbackVaryings = function (program, names, mode) { program.feedback = [mode, ...names].join(' '); };
	P.linkProgram = function (program) {
		g ??= this;
		asked++;
		program.which = name(...program.numbers, program.feedback);
		const both = program.numbers.map(has);
		if (!both.every(Boolean)) { made(program); drawn.push([program.which, program, walking]); return; }
		program.uniforms = [...new Map(both.flatMap((one) => one.uniforms))];
		program.blocks = [...new Set(both.flatMap((one) => one.blocks))];
		program.places = both[0].places;
		program.todo = [];
	};

	class Place { constructor(what) { this.what = what; } }      // of a uniform, for as long as there's no program to ask for the real one
	const answers = {
		getProgramParameter: (program, what) => what === g.LINK_STATUS ? true : what === g.ACTIVE_UNIFORMS ? program.uniforms.length : undefined,
		getProgramInfoLog: () => '',
		getAttribLocation: (program, what) => program.places.includes(what) ? program.places.indexOf(what) : undefined,
		getActiveUniform: (program, i) => { const [what, size] = program.uniforms[i]; return { name: size ? `${what}[0]` : what, size: size || 1, type: 0 }; },
		getUniformLocation: (program, what) => program.uniforms.some(([one]) => one === what.replace(/\[.*/, '')) ? new Place(what) : null,
		getUniformBlockIndex: (program, what) => { const i = program.blocks.indexOf(what); return i < 0 ? g.INVALID_INDEX : i; },
		uniformBlockBinding: (program, i, to) => { program.todo.push(['block', program.blocks[i], to]); return null; },
	};
	for (const f of [...Object.keys(answers), 'getActiveUniforms', 'getActiveUniformBlockName', 'getActiveUniformBlockParameter', 'getActiveAttrib', 'getUniformIndices', 'getUniform']) {
		P[f] = function (program, ...more) {
			const known = program?.todo && answers[f]?.(program, ...more);
			return known !== undefined ? known : real[f].call(this, program?.which ? made(program) : program, ...more);
		};
	}

	// Something is drawn with it now, so it has to be there and hear everything.
	const settle = (program) => {
		const { todo } = program, one = made(program), where = new Map();
		const find = (what) => { if (!where.has(what)) where.set(what, real.getUniformLocation.call(g, one, what)); return where.get(what); };
		program.todo = wants = undefined;
		if (!real.getProgramParameter.call(g, one, g.LINK_STATUS) && !g.isContextLost()) {
			wrong++;
			console.error('ERROR: a program for the graphics card went wrong', real.getProgramInfoLog.call(g, one));
			note.set(`off ${Date.now()}`);
			if (!walking && off()) location.reload();      // nobody plays yet
		}
		real.useProgram.call(g, one);
		for (const [f, what, ...more] of todo) {
			if (f !== 'block') { real[f].call(g, find(what), ...more); continue; }
			const block = real.getUniformBlockIndex.call(g, one, what);
			if (block !== g.INVALID_INDEX) real.uniformBlockBinding.call(g, one, block, ...more);
		}
		const notes = program.uniformLocsById ?? {};      // the engine's own
		for (const id in notes) if (notes[id] instanceof Place) notes[id] = find(notes[id].what);
		drawn.push([program.which, program, walking]);
	};
	P.useProgram = function (program) {
		wants = program?.todo ? program : undefined;
		if (!wants) real.useProgram.call(this, program?.which ? made(program) : program);
	};
	P.deleteProgram = function (program) {
		if (wants === program) wants = undefined;
		if (program?.made) real.deleteProgram.call(this, program.made);
		real.deleteProgram.call(this, program);
	};
	for (const f of ['drawArrays', 'drawElements', 'drawRangeElements', 'drawArraysInstanced', 'drawElementsInstanced', 'beginTransformFeedback']) {
		const draw = real[f];
		P[f] = function (a, b, c, d, e, h) { if (wants) settle(wants); draw.call(this, a, b, c, d, e, h); };
	}
	const tell = (f, at, more) => {
		const i = more.findIndex((one) => ArrayBuffer.isView(one));      // the engine's memory, there's something else in it later
		if (i >= 0) { const [list, from = 0, long = list.length - from] = more.splice(i); more.push(list.slice(from, from + long)); }
		if (at) wants.todo.push([f, at.what, ...more]);
	};
	for (const f of Object.keys(real).filter((f) => /^uniform(\d|Matrix)/.test(f))) {
		const say = real[f];
		P[f] = function (at, a, b, c, d) { if (wants) tell(f, at, [a, b, c, d]); else say.call(this, at, a, b, c, d); };
	}

	const pause = (ms) => new Promise((go) => setTimeout(go, ms));
	// So whatever else waits on the page can go on for a moment. A pause of 0 would take 4 ms.
	const breath = () => new Promise((go) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); go(); }; c.port2.postMessage(0); });
	const useless = () => `none ${file.programs.length} ${file.lines.length}`;      // what's kept when this list didn't help. Another one is tried again
	// Shaders are mostly the same lines, so every line is in the file only once, and a shader is a list of [from line, how many].
	const unpack = (runs, lines) => runs.flatMap((from, i) => i % 2 ? [] : lines.slice(from, from + runs[i + 1])).join('\n');
	// Graphics that are part of the processor begin without shadows, and that takes other programs. The same words as in game/quality.gd.
	const plain = (card) => /swiftshader|llvmpipe|softpipe|basic render|software|intel(?!.*arc)|radeon\(tm\) graphics|vega|mali|adreno/i.test(card);
	// The engine writes numbers into its shaders that come from this one. On graphics with another one none of the list would fit, and making it would only cost time.
	const like = () => real.getParameter.call(g, g.MAX_UNIFORM_BLOCK_SIZE);

	// In Firefox every question waits until all programs that are on their way are made. These the engine asks before it has drawn anything,
	// and nobody needs the browser for them.
	const answer = (canvas) => {
		const facts = new Map(Object.entries(WebGL2RenderingContext).filter(([f]) => /^(MAX_.*|VENDOR|RENDERER|VERSION)$/.test(f)).concat([['anisotropy', 0x84ff]]).map(([, what]) => [what, real.getParameter.call(g, what)]));
		P.getParameter = function (what) { return facts.get(what) ?? real.getParameter.call(this, what); };
		P.checkFramebufferStatus = function (what) { return drawn.length ? real.checkFramebufferStatus.call(this, what) : this.FRAMEBUFFER_COMPLETE; };
		for (const [f, side] of [['drawingBufferWidth', 'width'], ['drawingBufferHeight', 'height']]) {      // the picture is as big as its canvas
			const { get } = own[f];
			Object.defineProperty(P, f, { configurable: true, enumerable: true, get() { return drawn.length ? get.call(this) : canvas[side]; } });
		}
		// Twice it tries whether there's 3D here at all, each time with a new context that nobody ever draws with. So it gets this one.
		const { getContext } = HTMLCanvasElement.prototype;
		HTMLCanvasElement.prototype.getContext = function (kind, ...more) { return kind === 'webgl2' && !more.length && !drawn.length ? g : getContext.call(this, kind, ...more); };
	};

	// Call this as soon as there's a page. The engine gets the same picture to draw on when it asks for one.
	me.begin = async (canvas, card) => {
		file = await fetch('programs.json').then((got) => got.ok ? got.json() : null).catch(() => null);
		g = file ? canvas.getContext('webgl2', file.canvas) : null;
		if (!g) { file = null; return; }
		for (const e of g.getSupportedExtensions()) if (!/lose_context|debug/.test(e)) g.getExtension(e);
		answer(canvas);
		if (file.like !== like() || note.get() === useless()) { file = null; return; }
		const all = file.texts.map((runs) => number(unpack(runs, file.lines)));
		file.programs = file.programs.map(([vertex, fragment, feedback]) => [all[vertex], all[fragment], feedback]);
		const set = file.sets[note.get()] ?? file.sets[plain(card) ? 'plain' : 'full'] ?? Object.values(file.sets)[0], side = g.getExtension('KHR_parallel_shader_compile');
		for (const n of set.first) {
			if (drawn.length) break;      // it was quicker than the list
			const which = name(...file.programs[n]);
			ready.set(which, [...(ready.get(which) ?? []), make(...file.programs[n])]);
			if (side) g.flush();      // Firefox stands still when there are many of these
			await breath();
		}
		g.flush();
	};

	// Somebody walks around now. What's still on the list comes up later, so one after another is early enough.
	me.walks = async () => {
		if (walking) return;
		walking = true;
		await pause(3000);
		if (!file || wrong) return;
		if (!taken) { note.set(useless()); return; }      // whatever the reason is
		const had = new Set(drawn.map(([which]) => which)), names = file.programs.map((one) => name(...one));
		const fits = ({ first }) => first.filter((n) => had.has(names[n])).length / first.length;
		const [best, set] = Object.entries(file.sets).sort(([, a], [, b]) => fits(b) - fits(a))[0];
		note.set(best);
		// Firefox can't make them side by side, so its picture stops for a moment with every one. That's when nobody steers: before the first click, in a menu, or when somebody just looks.
		const side = g.getExtension('KHR_parallel_shader_compile');
		let moved = 0;
		for (const what of side ? [] : ['keydown', 'mousedown', 'mousemove', 'wheel']) addEventListener(what, () => { moved = performance.now(); }, { capture: true, passive: true });
		for (const n of set.later) {
			while (!side && document.pointerLockElement && performance.now() - moved < 1500) await pause(250);
			if (drawn.some(([which]) => which === names[n]) || ready.get(names[n])?.length) continue;
			const program = make(...file.programs[n]);
			ready.set(names[n], [program]);
			g.flush();
			for (let i = 0; side && i < 50 && !real.getProgramParameter.call(g, program, side.COMPLETION_STATUS_KHR); i++) await pause(100);
			await pause(200);      // the land still comes in, and a small processor has enough to do with that
		}
	};

	me.say = () => `${asked} programs, something was drawn with ${drawn.length} of them, ${drawn.filter(([, , late]) => !late).length} before the first step. ${taken} were ready, ${[...ready.values()].flat().length} are left over, ${wrong} went wrong`;

	// programs.json as it should be, with what was drawn with this time as the set with that name. `again` throws the old ones out.
	me.list = (which, again) => {
		const old = again || !file ? { sets: {}, programs: [], lines: [] } : file, lines = [...old.lines], where = new Map(), packed = new Map();
		const out = { canvas: g.getContextAttributes(), like: like(), sets: { ...old.sets }, programs: [], texts: [], lines };
		lines.forEach((line, i) => where.set(line, [...(where.get(line) ?? []), i]));
		const pack = (text) => {
			const list = text.split('\n'), runs = [];
			for (let i = 0; i < list.length;) {
				let at = lines.length, long = 0;
				for (const one of where.get(list[i]) ?? []) { let n = 1; while (i + n < list.length && lines[one + n] === list[i + n]) n++; if (n > long) { long = n; at = one; } }
				if (!long) { where.set(list[i], [...(where.get(list[i]) ?? []), at]); lines.push(list[i]); long = 1; }
				if (runs.length && runs.at(-2) + runs.at(-1) === at) runs[runs.length - 1] += long; else runs.push(at, long);
				i += long;
			}
			return runs;
		};
		const text = (i) => { if (!packed.has(i)) packed.set(i, out.texts.push(pack(texts[i])) - 1); return packed.get(i); };
		const names = new Map();
		const add = ([vertex, fragment, feedback]) => {
			const one = name(vertex, fragment, feedback);
			if (!names.has(one)) names.set(one, out.programs.push([text(vertex), text(fragment), ...(feedback ? [feedback] : [])]) - 1);
			return names.get(one);
		};
		old.programs.forEach(add);
		const all = drawn.map(([, program, late]) => [add([...program.numbers, program.feedback]), late]);
		out.sets[which] = { first: all.filter(([, late]) => !late).map(([n]) => n), later: all.filter(([, late]) => late).map(([n]) => n) };
		return JSON.stringify(out);
	};
})();
