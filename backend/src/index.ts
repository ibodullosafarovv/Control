import { createHandler, type Env } from './handler';

/**
 * Cloudflare module-worker entrypoint. Bindings are passed per invocation;
 * they are never read from a global.
 */
export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    return createHandler(env).fetch(request, ctx);
  },
  scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    return createHandler(env).scheduled(event, ctx);
  },
};
