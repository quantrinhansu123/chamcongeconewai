// Only the private HTTP service is a valid destination. Never forward a caller-supplied host.
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
    const headers = new Headers()
    for (const name of ['content-type', 'authorization', 'x-employee-session', 'x-eco-ticket', 'accept']) {
      if (request.headers.has(name)) headers.set(name, request.headers.get(name))
    }
    if (!['GET', 'POST', 'HEAD', 'PATCH', 'DELETE', 'PUT'].includes(request.method)) {
      return new Response(null, { status: 405 })
    }
    if (Number(request.headers.get('content-length')) > 26 * 1024 * 1024) {
      return new Response(null, { status: 413 })
    }
    const path = url.pathname + url.search
    try {
      const upstream = await env.CLOCK.fetch('http://127.0.0.1:8000' + path, {
        method: request.method, headers, body: request.body, redirect: 'manual',
      })
      const response = new Response(upstream.body, upstream)
      response.headers.set('Cache-Control', 'private, no-store')
      response.headers.set('X-Content-Type-Options', 'nosniff')
      return response
    } catch {
      return Response.json({ code: 'unavailable', detail: 'Máy chủ chấm công tạm thời chưa sẵn sàng.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } })
    }
  },
}
