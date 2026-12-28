// Every file of the game comes through here and gets the two headers that a page needs for threads.
// It keeps nothing, so whoever comes back always gets the newest game. Only the engine (.wasm) goes past it: a browser remembers what
// it made of that file, but not when somebody else had it first. Another engine has another name, see tools/web.ps1.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
	const asked = e.request;
	const from = new URL(asked.url);
	if (asked.method !== 'GET' || from.origin !== location.origin || from.pathname.endsWith('.wasm')) return;
	e.respondWith((async () => {
		const got = await fetch(asked.mode === 'navigate' ? asked.url : asked, { cache: 'no-cache' });      // asks the site if there's a newer one
		if (!got.status) return got;
		const headers = new Headers(got.headers);
		headers.set('Cross-Origin-Opener-Policy', 'same-origin');
		headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
		return new Response(got.body, { status: got.status, statusText: got.statusText, headers });
	})());
});
