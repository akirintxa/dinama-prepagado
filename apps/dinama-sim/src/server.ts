import { buildSim } from './sim.js';

const port = Number(process.env.PORT ?? 4010);
const { app } = buildSim();
app.listen({ port, host: '0.0.0.0' }).then(() => console.log(`dinama-sim escuchando en ${port}`));
