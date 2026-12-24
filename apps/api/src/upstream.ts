// Initialization can be replayed safely. A checkout or cart change cannot.
export const fetchWithStartupRetry: typeof fetch = async (input, init) => {
  let initialize = false;
  if (typeof init?.body === "string") {
    try { initialize = JSON.parse(init.body)?.method === "initialize"; } catch { /* Non-JSON transport request. */ }
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(input, init);
      if (!initialize || attempt >= 2 || ![502, 503, 504].includes(response.status)) return response;
      await response.body?.cancel();
    } catch (error) {
      if (!initialize || attempt >= 2 || init?.signal?.aborted) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
  }
};

export function chatErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (/budget|Restaurant unavailable|cart is empty|does not meet|dish contains|stale confirmation/i.test(message) && message.length < 200 && !/[<>]/.test(message)) return message;
  return "The ordering service could not complete this request. Check your cart or order status before trying again.";
}
