import "./config.js";
import { app } from "./server.js";

const port = Number(process.env.PORT ?? process.env.API_PORT ?? 3000);
app.listen(port, "0.0.0.0", () => console.log(`Billiard Manager listening on port ${port}`));
