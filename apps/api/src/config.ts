import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1),
  /** See ResultsConfig.maxSpeedMPerMin. 3000 m/min = 180 km/h, above any recorded pigeon. */
  MAX_SPEED_M_PER_MIN: z.coerce.number().positive().default(3000),
  /** Clock audit slack for a judge reading the clock by eye. */
  CLOCK_TOLERANCE_MS: z.coerce.number().nonnegative().default(1000),
  LOG_LEVEL: z.string().default('info'),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  return envSchema.parse(env);
}
