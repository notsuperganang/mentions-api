import "dotenv/config";

export const config = {
  databaseUrl:
    process.env.DATABASE_URL ??
    "postgres://mentions:mentions@localhost:5432/mentions",
  port: Number(process.env.PORT ?? 3000),
};
