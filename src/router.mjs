// Public entry point. Kept in its own tiny Worker so its isolates start fast: the Rails snapshot lives
// in the rails-on-workers-app script and is only loaded by the Durable Object.
export default {
  fetch(request, env) {
    return env.RAILS.get(env.RAILS.idFromName("main")).fetch(request);
  },
};
