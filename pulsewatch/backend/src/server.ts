import { app } from "./app.ts";

const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, "127.0.0.1");
server.once("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EADDRINUSE") {
    console.error(`Port ${port} is already in use. Check http://127.0.0.1:${port}/api/health before starting another server.`);
  } else {
    console.error("PulseWatch could not start:", error.message);
  }
  process.exitCode = 1;
});
server.once("listening", () => {
  const address = server.address();
  if (address && typeof address === "object") {
    console.log(`PulseWatch dashboard running at http://127.0.0.1:${address.port}/`);
  }
});
