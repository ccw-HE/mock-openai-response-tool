import Fastify, { type FastifyInstance } from 'fastify'
import cors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const projectRoot = process.cwd()
const configPath = path.join(projectRoot, 'data', 'config.json')
const webDistPath = path.join(projectRoot, 'dist', 'web')
const LOCAL_HOST = 'localhost'
const DOCKER_HOST = 'host.docker.internal'
const OPENAI_API_BASE_PATH = '/v1'
const CHAT_PATH = '/v1/chat/completions'
const MODEL_PATH = '/model'
const OPENAI_MODELS_PATH = '/v1/models'
const WEB_PORT = 5000
const MOCK_PORTS = [5001, 5002, 5003] as const
const ALLOWED_STATUS = [200, 429, 403, 401, 500, 503, 504] as const

type MockPort = (typeof MOCK_PORTS)[number]
type MockStatus = (typeof ALLOWED_STATUS)[number]
type PortConfig = { port: MockPort; status: MockStatus }
type AppConfig = { apiKey: string; ports: Record<string, PortConfig> }

type RuntimeState = {
  config: AppConfig
  updatedAt: string
}

const defaultConfig: AppConfig = {
  apiKey: 'sk-mock-local-test',
  ports: Object.fromEntries(MOCK_PORTS.map((port) => [String(port), { port, status: 200 }])) as Record<string, PortConfig>,
}

const state: RuntimeState = {
  config: structuredClone(defaultConfig),
  updatedAt: new Date().toISOString(),
}

function now() {
  const date = new Date()
  return {
    iso: date.toISOString(),
    local: date.toLocaleString('zh-CN', { hour12: false }),
    unixMs: date.getTime(),
  }
}

function modelName(port: MockPort) {
  return `GPT${port}`
}

function endpointUrl(host: string, port: MockPort, routePath: string) {
  return `http://${host}:${port}${routePath}`
}

function endpointSet(host: string, port: MockPort) {
  return {
    baseUrl: endpointUrl(host, port, OPENAI_API_BASE_PATH),
    chatUrl: endpointUrl(host, port, CHAT_PATH),
    modelUrl: endpointUrl(host, port, MODEL_PATH),
    openaiModelsUrl: endpointUrl(host, port, OPENAI_MODELS_PATH),
  }
}

function normalizeConfig(input: Partial<AppConfig> | undefined): AppConfig {
  const next = structuredClone(defaultConfig)
  if (typeof input?.apiKey === 'string' && input.apiKey.trim()) {
    next.apiKey = input.apiKey.trim()
  }
  for (const port of MOCK_PORTS) {
    const rawStatus = input?.ports?.[String(port)]?.status
    if (ALLOWED_STATUS.includes(rawStatus as MockStatus)) {
      next.ports[String(port)] = { port, status: rawStatus as MockStatus }
    }
  }
  return next
}

async function loadConfig() {
  await mkdir(path.dirname(configPath), { recursive: true })
  if (!existsSync(configPath)) {
    await saveConfig(defaultConfig)
    return
  }
  const raw = await readFile(configPath, 'utf8')
  state.config = normalizeConfig(JSON.parse(raw) as Partial<AppConfig>)
  state.updatedAt = new Date().toISOString()
}

async function saveConfig(config: AppConfig) {
  state.config = normalizeConfig(config)
  state.updatedAt = new Date().toISOString()
  await writeFile(configPath, JSON.stringify(state.config, null, 2), 'utf8')
}

function configView() {
  return {
    apiKey: state.config.apiKey,
    updatedAt: state.updatedAt,
    chatPath: CHAT_PATH,
    modelPath: MODEL_PATH,
    openaiModelsPath: OPENAI_MODELS_PATH,
    openaiApiBasePath: OPENAI_API_BASE_PATH,
    webPort: WEB_PORT,
    ports: MOCK_PORTS.map((port) => ({
      port,
      status: state.config.ports[String(port)].status,
      modelName: modelName(port),
      chatUrl: endpointUrl(LOCAL_HOST, port, CHAT_PATH),
      modelUrl: endpointUrl(LOCAL_HOST, port, MODEL_PATH),
      openaiModelsUrl: endpointUrl(LOCAL_HOST, port, OPENAI_MODELS_PATH),
      local: endpointSet(LOCAL_HOST, port),
      docker: endpointSet(DOCKER_HOST, port),
    })),
    allowedStatus: ALLOWED_STATUS,
  }
}

function authOk(header: string | undefined) {
  return header === `Bearer ${state.config.apiKey}`
}

function errorMessage(status: MockStatus) {
  const messages: Record<Exclude<MockStatus, 200>, string> = {
    429: 'Rate limit reached for mock endpoint.',
    403: 'The mock endpoint refused this request.',
    401: 'Missing or invalid mock API key.',
    500: 'Mock internal server error.',
    503: 'Mock service temporarily unavailable.',
    504: 'Mock upstream timeout.',
  }
  return messages[status as Exclude<MockStatus, 200>]
}

function successPayload(port: MockPort, requestId: string) {
  const time = now()
  return {
    id: `chatcmpl_mock_${port}_${time.unixMs}`,
    object: 'chat.completion',
    created: Math.floor(time.unixMs / 1000),
    model: modelName(port),
    system_time: time,
    mock: {
      port,
      status: 200,
      path: CHAT_PATH,
      request_id: requestId,
    },
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: `mock success from port ${port} at ${time.local}`,
        },
        finish_reason: 'stop',
      },
    ],
    usage: {
      prompt_tokens: 1,
      completion_tokens: 1,
      total_tokens: 2,
    },
  }
}

function modelListPayload(port: MockPort, requestId: string, requestPath: string) {
  const time = now()
  return {
    object: 'list',
    data: [
      {
        id: modelName(port),
        object: 'model',
        created: Math.floor(time.unixMs / 1000),
        owned_by: 'mock-api-response-tool',
      },
    ],
    system_time: time,
    mock: {
      port,
      path: requestPath,
      model_path: MODEL_PATH,
      openai_compatible_path: OPENAI_MODELS_PATH,
      request_id: requestId,
    },
  }
}

function errorPayload(port: MockPort, status: MockStatus, requestId: string, requestPath = CHAT_PATH) {
  const time = now()
  return {
    error: {
      message: errorMessage(status),
      type: 'mock_error',
      code: String(status),
    },
    system_time: time,
    mock: {
      port,
      status,
      path: requestPath,
      request_id: requestId,
    },
  }
}

function createRequestId() {
  return `mock-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

async function registerMockRoutes(app: FastifyInstance, port: MockPort) {
  await app.register(cors, { origin: true })

  app.get('/health', async () => ({
    ok: true,
    port,
    status: state.config.ports[String(port)].status,
    model: modelName(port),
    time: now(),
  }))

  async function handleModels(request: { headers: { authorization?: string } }, reply: { header: (name: string, value: string) => void; code: (statusCode: number) => { send: (payload: unknown) => unknown }; send: (payload: unknown) => unknown }, requestPath: string) {
    const requestId = createRequestId()
    reply.header('x-request-id', requestId)
    reply.header('x-mock-port', String(port))
    reply.header('x-mock-model', modelName(port))

    if (!authOk(request.headers.authorization)) {
      return reply.code(401).send(errorPayload(port, 401, requestId, requestPath))
    }

    return reply.send(modelListPayload(port, requestId, requestPath))
  }

  app.get(MODEL_PATH, (request, reply) => handleModels(request, reply, MODEL_PATH))
  app.get(OPENAI_MODELS_PATH, (request, reply) => handleModels(request, reply, OPENAI_MODELS_PATH))

  app.post(CHAT_PATH, async (request, reply) => {
    const requestId = createRequestId()
    reply.header('x-request-id', requestId)
    reply.header('x-mock-port', String(port))
    reply.header('x-mock-path', CHAT_PATH)
    reply.header('x-mock-model', modelName(port))

    if (!authOk(request.headers.authorization)) {
      return reply.code(401).send(errorPayload(port, 401, requestId))
    }

    const status = state.config.ports[String(port)].status
    if (status === 200) {
      return reply.code(200).send(successPayload(port, requestId))
    }
    return reply.code(status).send(errorPayload(port, status, requestId))
  })

  app.setNotFoundHandler(async (request, reply) => {
    return reply.code(404).send({
      error: {
        message: `Only POST ${CHAT_PATH}, GET ${MODEL_PATH}, and GET ${OPENAI_MODELS_PATH} are supported in v1.`,
        type: 'not_found',
        code: '404',
      },
      system_time: now(),
      mock: { port, path: request.url },
    })
  })
}

async function createWebServer() {
  const app = Fastify({ logger: false })
  await app.register(cors, { origin: true })

  app.get('/api/config', async () => configView())
  app.put('/api/config', async (request, reply) => {
    const body = request.body as Partial<AppConfig>
    await saveConfig(normalizeConfig(body))
    return reply.send(configView())
  })
  app.get('/api/health', async () => ({ ok: true, time: now(), config: configView() }))

  if (existsSync(webDistPath)) {
    await app.register(fastifyStatic, { root: webDistPath })
    app.setNotFoundHandler(async (_request, reply) => reply.sendFile('index.html'))
  } else {
    app.get('/', async (_request, reply) => {
      reply.type('text/html').send('<h1>Mock API Console</h1><p>Please run npm run build first.</p>')
    })
  }

  return app
}

async function main() {
  await loadConfig()
  const servers: Array<{ port: number; app: FastifyInstance }> = []

  for (const port of MOCK_PORTS) {
    const app = Fastify({ logger: false })
    await registerMockRoutes(app, port)
    await app.listen({ port, host: '0.0.0.0' })
    servers.push({ port, app })
  }

  const web = await createWebServer()
  await web.listen({ port: WEB_PORT, host: '0.0.0.0' })
  servers.push({ port: WEB_PORT, app: web })

  console.log(`WebUI: http://localhost:${WEB_PORT}`)
  for (const port of MOCK_PORTS) {
    console.log(`Mock ${port}: POST http://localhost:${port}${CHAT_PATH}`)
    console.log(`Model ${port}: GET http://localhost:${port}${MODEL_PATH} (${modelName(port)})`)
  }

  const shutdown = async () => {
    await Promise.all(servers.map(({ app }) => app.close()))
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
