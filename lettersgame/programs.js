// Every kind of material is a program for the graphics card, and a browser needs up to a second to make one. The engine wants dozens of
// them before there's anything to see, and waits for one after another. But the page knows which ones from the last time somebody wrote
// them down (programs.json, see tools/programs.gd). So it has all of them made side by side while the game still loads, and hands them
// over when the engine asks. A program that isn't on the list is made the usual way, so an old list only costs time.
(() => {
	const P = window.WebGL2RenderingContext?.prototype;
	const me = window.programs = { begin: async () => {}, walks: async () => {}, say: () => 'none', list: () => '' };
	if (!P) return;
	const { shaderSource, compileShader, getShaderParameter, getShaderSource, attachShader, transformFeedbackVaryings, linkProgram, getProgramParameter, useProgram, deleteProgram } = P;
	let g, file, texts = [], make; // what it's all drawn with, the list, all shaders in it, and what makes the program with that number
	const known = new Map();       // the text of a shader -> its number
	const ready = new Map();       // the name of a program -> all of them that are made or being made
	const asked = [];              // [name, program, did somebody walk already], everything the engine wanted
	const name = (vertex, fragment, feedback) => [vertex, fragment, feedback ?? ''].join();
	let taken = 0, walking = false;

	// The engine prepares every material once more with all kinds of lamps and fog in it, and nothing in this game has those.
	const LAMPS = ['LIGHTMAP', 'LIGHT_DIRECTIONAL', 'LIGHT_OMNI', 'LIGHT_SPOT', 'LIGHT_AREA', 'FOG'].map((kind) => `#define DISABLE_${kind}\n`);
	P.shaderSource = function (shader, text) {
		if (text.includes('#define BASE_PASS\n') && !LAMPS.some((lamp) => text.includes(lamp))) text = text.replace('#define BASE_PASS\n', `${LAMPS.join('')}#define BASE_PASS\n`);
		shader.number = known.get(text);
		shaderSource.call(this, shader, text);
	};
	// Whether a program is there already only shows when both of its shaders are, so one we know has to wait until then.
	P.compileShader = function (shader) { shader.waits = shader.number !== undefined; if (!shader.waits) compileShader.call(this, shader); };
	P.getShaderParameter = function (shader, what) { return shader.waits && what === this.COMPILE_STATUS ? true : getShaderParameter.call(this, shader, what); };
	P.attachShader = function (program, shader) { attachShader.call(this, program, shader); (program.parts ??= {})[getShaderParameter.call(this, shader, this.SHADER_TYPE)] = shader; };
	P.transformFeedbackVaryings = function (program, names, mode) { transformFeedbackVaryings.call(this, program, names, mode); program.feedback = [mode, ...names].join(' '); };
	P.linkProgram = function (program) {
		g ??= this;
		const parts = [program.parts[this.VERTEX_SHADER], program.parts[this.FRAGMENT_SHADER]], which = name(...parts.map((s) => s.number ?? '?'), program.feedback);
		asked.push([which, program, walking]);
		program.made = ready.get(which)?.shift();
		if (program.made) { taken++; return; }
		for (const s of parts) if (s.waits) { s.waits = false; compileShader.call(this, s); }
		linkProgram.call(this, program);
	};
	// The engine goes on with the program it knows, and here it's swapped for the one that's made.
	P.useProgram = function (program) { useProgram.call(this, program?.made ?? program); };
	P.deleteProgram = function (program) { if (program?.made) deleteProgram.call(this, program.made); deleteProgram.call(this, program); };
	for (const f of ['getProgramParameter', 'getProgramInfoLog', 'getActiveUniform', 'getActiveUniforms', 'getActiveUniformBlockName', 'getActiveUniformBlockParameter',
		'getActiveAttrib', 'getUniformLocation', 'getUniformIndices', 'getUniformBlockIndex', 'uniformBlockBinding', 'getAttribLocation', 'getUniform']) {
		const real = P[f];
		P[f] = function (program, ...more) { return real.call(this, program?.made ?? program, ...more); };
	}

	// Shaders are mostly the same lines, so every line is in the file only once, and a shader is a list of [from line, how many].
	const unpack = (runs, lines) => runs.flatMap((from, i) => i % 2 ? [] : lines.slice(from, from + runs[i + 1])).join('\n');
	const pause = (ms) => new Promise((go) => setTimeout(go, ms));
	// So whatever else waits on the page can go on for a moment. A pause of 0 would take 4 ms.
	const breath = () => new Promise((go) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); go(); }; c.port2.postMessage(0); });
	const kept = { get: () => { try { return localStorage.getItem('programs'); } catch { return null; } }, set: (what) => { try { localStorage.setItem('programs', what); } catch { /* a private window */ } } };
	const useless = () => `none ${file.programs.length} ${file.lines.length}`;      // what's kept when this list didn't help. Another one is tried again
	// Graphics that are part of the processor begin without shadows, and that takes other programs. The same words as in game/quality.gd.
	const plain = (card) => /swiftshader|llvmpipe|softpipe|basic render|software|intel(?!.*arc)|radeon\(tm\) graphics|vega|mali|adreno/i.test(card);

	// The engine writes numbers into its shaders that come from this one. On graphics with another one none of the list would fit, and making it would only cost time.
	const like = () => g.getParameter(g.MAX_UNIFORM_BLOCK_SIZE);

	// Call this as soon as there's a page. The engine gets the same picture to draw on when it asks for one.
	me.begin = async (canvas, card) => {
		file = await fetch('programs.json').then((got) => got.ok ? got.json() : null).catch(() => null);
		g = file ? canvas.getContext('webgl2', file.canvas) : null;
		if (!g) return;
		for (const e of g.getSupportedExtensions()) if (!/lose_context|debug/.test(e)) g.getExtension(e);
		if (file.like !== like() || kept.get() === useless()) return;
		texts = file.texts.map((runs) => unpack(runs, file.lines));
		texts.forEach((text, i) => known.set(text, i));
		const shaders = [];
		const shader = (kind, i) => { if (!shaders[i]) { shaders[i] = g.createShader(kind); shaderSource.call(g, shaders[i], texts[i]); compileShader.call(g, shaders[i]); } return shaders[i]; };
		make = (n) => {
			const [vertex, fragment, feedback] = file.programs[n], program = g.createProgram(), which = name(vertex, fragment, feedback);
			attachShader.call(g, program, shader(g.VERTEX_SHADER, vertex));
			attachShader.call(g, program, shader(g.FRAGMENT_SHADER, fragment));
			if (feedback) { const [mode, ...names] = feedback.split(' '); transformFeedbackVaryings.call(g, program, names, +mode); }
			linkProgram.call(g, program);
			g.flush();
			ready.set(which, [...(ready.get(which) ?? []), program]);
			return program;
		};
		const set = file.sets[kept.get()] ?? file.sets[plain(card) ? 'plain' : 'full'] ?? Object.values(file.sets)[0];
		// Whoever has been here before gets the game so quickly that the engine asks while this still goes on. Then it has made some itself.
		const names = file.programs.map((one) => name(...one)), times = new Map();
		for (const n of set.first) {
			times.set(names[n], (times.get(names[n]) ?? 0) + 1);
			if (asked.filter(([which]) => which === names[n]).length >= times.get(names[n])) continue;
			make(n);
			await breath();
		}
	};

	// Somebody walks around now. What's still on the list comes up later, so one after another is early enough.
	me.walks = async () => {
		if (walking) return;
		walking = true;
		await pause(3000);
		if (!make) return;
		if (!taken) { kept.set(useless()); return; }      // whatever the reason is
		const had = new Set(asked.map(([which]) => which)), names = file.programs.map((one) => name(...one));
		const fits = ({ first }) => first.filter((n) => had.has(names[n])).length / first.length;
		const [best, set] = Object.entries(file.sets).sort(([, a], [, b]) => fits(b) - fits(a))[0];
		kept.set(best);
		const side = g.getExtension('KHR_parallel_shader_compile');      // without it the game would stand still for every one
		for (const n of side ? set.later : []) {
			if (asked.some(([which]) => which === names[n]) || ready.get(names[n])?.length) continue;
			const program = make(n);
			for (let i = 0; i < 50 && !getProgramParameter.call(g, program, side.COMPLETION_STATUS_KHR); i++) await pause(100);
			await pause(200);      // the land still comes in, and a small processor has enough to do with that
		}
		texts = []; make = null;
	};

	me.say = () => `${asked.length} programs, ${asked.filter(([, , late]) => !late).length} of them before the first step. ${taken} were ready, ${[...ready.values()].flat().length} are left over`;

	// programs.json as it should be, with what the engine wanted this time as the set with that name. `again` throws the old ones out.
	me.list = (which, again) => {
		const old = again || !file ? { sets: {}, programs: [], texts: [], lines: [] } : file, lines = [...old.lines], where = new Map();
		const out = { canvas: g.getContextAttributes(), like: like(), sets: { ...old.sets }, programs: [...old.programs], texts: [...old.texts], lines };
		const numbers = new Map(old.texts.map((runs, i) => [unpack(runs, old.lines), i])), names = new Map(old.programs.map((one, i) => [name(...one), i]));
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
		const number = (text) => { if (!numbers.has(text)) { numbers.set(text, numbers.size); out.texts.push(pack(text)); } return numbers.get(text); };
		const add = ([, program]) => {
			const [vertex, fragment] = [g.VERTEX_SHADER, g.FRAGMENT_SHADER].map((kind) => getShaderSource.call(g, program.parts[kind]));
			if (!vertex || !fragment) return -1;      // it's gone already
			const one = [number(vertex), number(fragment), ...(program.feedback ? [program.feedback] : [])];
			if (!names.has(name(...one))) { names.set(name(...one), names.size); out.programs.push(one); }
			return names.get(name(...one));
		};
		const all = asked.map((one) => [add(one), one[2]]).filter(([n]) => n >= 0);
		out.sets[which] = { first: all.filter(([, late]) => !late).map(([n]) => n), later: all.filter(([, late]) => late).map(([n]) => n) };
		return JSON.stringify(out);
	};
})();
