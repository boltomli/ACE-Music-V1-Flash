/** What `ask` is answered. One answer that does not come says nothing about the work it asks after,
 *  so it is asked for again, a few times. An error with a `status` is an answer. */
export async function steady(ask, tries = 10, wait = 1000) {
  for (let missed = 1; ; missed += 1) {
    try { return await ask(); } catch (error) { if (error.status || missed >= tries) throw error; }
    await new Promise((done) => setTimeout(done, wait));
  }
}
