# Jezzy AI

**An AI-powered chatbot with multi-provider support, intelligent memory, and document handling.**

Jezzy AI is a web-based AI chatbot designed to provide an interactive conversational experience. It supports multiple AI providers, allowing users to interact with different AI models through a unified interface.

## Features

- **AI Chat:** Have conversations with AI through a clean, modern interface.
- **Multi-Provider Support:** Supports Google Gemini, OpenAI, and Anthropic Claude.
- **User Authentication:** Register and sign in using email and password or Google authentication.
- **Conversation History:** Save and access previous conversations.
- **AI Memory:** Retain relevant information to provide more contextual responses.
- **Attachment Support:** Upload and interact with supported documents and files.
- **Document Generation:** Generate downloadable documents through AI.
- **Web Search:** Retrieve relevant information from the web.
- **Knowledge Learning:** Store and retrieve information for future conversations.
- **Light and Dark Mode:** Switch between themes.
- **Cloud Storage:** Store uploaded files using Cloudflare R2.

## Technology Stack

| Category | Technologies |
|---|---|
| Framework | Next.js |
| Language | TypeScript |
| Frontend | React |
| Styling | Tailwind CSS |
| UI Components | shadcn/ui |
| Icons | Lucide React |
| AI Integration | Vercel AI SDK |
| AI Providers | Google Gemini, OpenAI, Anthropic Claude |
| Database | Neon PostgreSQL |
| ORM | Drizzle ORM |
| Authentication | Better Auth |
| File Storage | Cloudflare R2 |
| Email Service | Resend |
| Deployment | Vercel |

## Getting Started

### Prerequisites

Before running the project, make sure you have:

- Node.js installed.
- npm installed.
- A Neon PostgreSQL database.
- API credentials for your chosen AI provider.
- Cloudflare R2 credentials if using file storage.
- Google OAuth credentials if enabling Google sign-in.
- Resend API credentials if enabling email functionality.

### Installation

1. Clone the repository:

   ```bash
   git clone YOUR_REPOSITORY_URL
   ```

2. Navigate to the project directory:

   ```bash
   cd jezzy-ai
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

4. Create a `.env.local` file in the project root and configure the required environment variables.

5. Start the development server:

   ```bash
   npm run dev
   ```

6. Open your browser:

   ```text
   http://localhost:3000
   ```

## Environment Variables

Jezzy AI uses environment variables to configure its database, authentication, AI providers, storage, and email services.

Refer to `.env.example` for the required variable names and configuration instructions.

**Important:** Never commit `.env.local`, API keys, database credentials, authentication secrets, or other sensitive information to GitHub.

## Deployment

Jezzy AI is deployed using Vercel.

The production application is available at:

**https://jezzy-ai.vercel.app**

## Project Status

Jezzy AI is an actively developed personal AI chatbot project. Features and improvements may continue to evolve.

## License

This project currently has no specified open-source license. All rights are reserved by the project owner unless a license is added.
