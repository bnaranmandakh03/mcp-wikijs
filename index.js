import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import axios from "axios";

const WIKIJS_URL = process.env.WIKIJS_URL;
const WIKIJS_API_KEY = process.env.WIKIJS_API_KEY;

if (!WIKIJS_URL || !WIKIJS_API_KEY) {
  console.error("Missing WIKIJS_URL or WIKIJS_API_KEY environment variables");
  process.exit(1);
}

const wiki = axios.create({
  baseURL: WIKIJS_URL,
  headers: { Authorization: `Bearer ${WIKIJS_API_KEY}` },
});

async function graphql(query, variables = {}) {
  const res = await wiki.post("/graphql", { query, variables });
  if (res.data.errors) throw new Error(res.data.errors[0].message);
  return res.data.data;
}

const server = new Server(
  { name: "wikijs", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "search_pages",
      description: "Search for pages in Wiki.js by keyword",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search keyword" },
        },
        required: ["query"],
      },
    },
    {
      name: "get_page",
      description: "Get the full content of a Wiki.js page by its path",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Page path e.g. /home or /docs/setup" },
        },
        required: ["path"],
      },
    },
    {
      name: "list_pages",
      description: "List all pages in Wiki.js",
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "number", description: "Max pages to return (default 20)" },
        },
      },
    },
    {
      name: "create_page",
      description: "Create a new page in Wiki.js",
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", description: "Page title" },
          path: { type: "string", description: "Page path e.g. docs/new-page" },
          content: { type: "string", description: "Page content in Markdown" },
          description: { type: "string", description: "Short page description" },
        },
        required: ["title", "path", "content"],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;

  try {
    if (name === "search_pages") {
      const data = await graphql(
        `query($query: String!) {
          search { query(query: $query) {
            results { title path description }
          }}
        }`,
        { query: args.query }
      );
      const results = data.search.query.results;
      const text = results.length
        ? results.map((r) => `**${r.title}** (${r.path})\n${r.description}`).join("\n\n")
        : "No results found.";
      return { content: [{ type: "text", text }] };
    }

    if (name === "get_page") {
      const data = await graphql(
        `query($path: String!) {
          pages { singleByPath(path: $path, locale: "en") {
            title content updatedAt
          }}
        }`,
        { path: args.path }
      );
      const page = data.pages.singleByPath;
      if (!page) return { content: [{ type: "text", text: "Page not found." }] };
      return { content: [{ type: "text", text: `# ${page.title}\n\n${page.content}` }] };
    }

    if (name === "list_pages") {
      const limit = args.limit ?? 20;
      const data = await graphql(
        `query($limit: Int!) {
          pages { list(limit: $limit) { id title path updatedAt } }
        }`,
        { limit }
      );
      const pages = data.pages.list;
      const text = pages.map((p) => `- **${p.title}** → ${p.path}`).join("\n");
      return { content: [{ type: "text", text: text || "No pages found." }] };
    }

    if (name === "create_page") {
      const data = await graphql(
        `mutation($title: String!, $path: String!, $content: String!, $description: String) {
          pages { create(
            title: $title
            path: $path
            content: $content
            description: $description
            editor: "markdown"
            locale: "en"
            isPublished: true
            isPrivate: false
            tags: []
          ) { responseResult { succeeded message } page { id path } } }
        }`,
        {
          title: args.title,
          path: args.path,
          content: args.content,
          description: args.description ?? "",
        }
      );
      const result = data.pages.create.responseResult;
      return {
        content: [{ type: "text", text: result.succeeded ? `Page created: ${args.path}` : `Failed: ${result.message}` }],
      };
    }

    return { content: [{ type: "text", text: `Unknown tool: ${name}` }] };
  } catch (err) {
    return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
