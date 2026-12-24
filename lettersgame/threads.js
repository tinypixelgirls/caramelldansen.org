// Every file of the game comes through here and gets the two headers that a page needs for threads.
// It keeps nothing, so whoever comes back always gets the newest game.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
	const asked = e.request;
	if (asked.method !== 'GET' || new URL(asked.url).origin !== location.origin) return;
	e.respondWith((async () => {
		const got = await fetch(asked.mode === 'navigate' ? asked.url : asked, { cache: 'no-cache' });      // asks the site if there's a newer one
		if (!got.status) return got;
		const headers = new Headers(got.headers);
		headers.set('Cross-Origin-Opener-Policy', 'same-origin');
		headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
		return new Response(got.body, { status: got.status, statusText: got.statusText, headers });
	})());
});
