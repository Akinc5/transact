export async function api(path, body) {
  const response = await fetch('/api' + path, {
    ...(body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    signal: AbortSignal.timeout(15000),
    cache: 'no-store',
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(typeof data.detail === 'string' ? data.detail : 'Request failed (' + response.status + ')');
    error.status = response.status;
    throw error;
  }
  return data;
}
