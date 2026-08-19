import { createApp } from "./app.js";
import { config } from "./config.js";

const app = createApp();

app.listen(config.port, () => {
  console.log(`mentions-api listening on http://localhost:${config.port}`);
});
