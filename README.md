# Pet Nova

Portal comunitário de proteção animal de Nova Andradina, MS. A aplicação ajuda moradores a divulgar ocorrências, localizar animais e acompanhar adoções.

## Funcionalidades

- Catálogos públicos de animais perdidos, encontrados e disponíveis para adoção, com filtros e mapa por bairro aproximado.
- Registro de avistamentos privados, sugestões de correspondência entre casos e confirmação de reencontros.
- Cartazes em PNG com QR Code e endereço público da publicação.
- Envio de interesse em adoção, mensagens entre participantes e reserva de um animal por vez.
- Painel de moderação com revisão de anúncios, denúncias e indicadores.

## Executar localmente

Use Node.js 24, npm, Git e Docker Compose v2. Clone o repositório e entre na pasta do projeto.

```sh
git clone https://github.com/kaiquefernandes027/pet-nova.git
cd pet-nova
```

Crie o arquivo `.env` a partir do [modelo de configuração](.env.example). No Linux ou macOS, use `cp .env.example .env`. No PowerShell, use `Copy-Item .env.example .env`.

```sh
docker compose up -d --wait postgres
npm ci
npm run build
npm run db:deploy
npm run db:seed
npm run dev
```

| Serviço | Endereço local |
|---|---|
| Portal | [127.0.0.1:4189](http://127.0.0.1:4189/) |
| Swagger/OpenAPI | [127.0.0.1:4318/api/docs](http://127.0.0.1:4318/api/docs) |
| Saúde da API e do banco | [127.0.0.1:4318/api/v1/health](http://127.0.0.1:4318/api/v1/health) |

O Compose publica o PostgreSQL na porta `55448`. Se usar um servidor PostgreSQL existente, crie um banco exclusivo, ajuste `DATABASE_URL` e pule a inicialização do contêiner. A migração requer a extensão `unaccent` instalada ou permissão para instalá-la.

### Contas de demonstração

O modo de demonstração oferece links locais de verificação e recuperação, armazenamento em `.local/media` e seis publicações fictícias ilustradas com o material do projeto. As contas de teste abaixo têm a senha `PetNova2027!`.

| Cenário de uso | E-mail |
|---|---|
| Tutor | `tutor@petnova.example` |
| Morador | `morador@petnova.example` |
| Protetor | `protetor@petnova.example` |
| Moderador | `moderador@petnova.example` |
| Administrador | `admin@petnova.example` |

## Stack tecnológica

| Camada | Tecnologia | Motivo |
|---|---|---|
| Frontend | React, Vite, TypeScript e React Router | Interface responsiva com catálogos públicos e painéis autenticados |
| Interface | Tailwind CSS e componentes no padrão shadcn/ui | Componentes reutilizáveis e paleta dos wireframes |
| Dados e formulários | TanStack Query, Axios, React Hook Form e Zod | Cache da interface, requisições e formulários com erros contextualizados |
| API | NestJS, DTOs Zod e Swagger/OpenAPI | Validação independente da interface e documentação dos recursos REST |
| Persistência | PostgreSQL e Prisma | Restrições, transações, migrações e busca textual em português com `unaccent` |
| Sessões | Argon2id, JWT, refresh rotativo e TOTP | Senhas protegidas, sessões revogáveis e segundo fator para operadores em produção |
| Arquivos | Sharp e Cloudflare R2 | Recodificação, miniaturas e armazenamento de imagens com controle de acesso |
| Mapa | Leaflet, React Leaflet e OpenStreetMap | Áreas aproximadas, com lista equivalente para navegação sem mapa |
| Cartaz | Canvas e QR Code | Imagem PNG com o código público e endereço que acompanha o estado do anúncio |
| Indicadores | Recharts | Visualização de declarações e confirmações agregadas |
| Operação | Docker, Nginx e GitHub Actions | Contêineres, proxy no mesmo domínio e verificação automatizada |
| Testes | Jest e Playwright | Regras, navegação, permissões e concorrência com PostgreSQL real |
| Instalação | Manifesto, ícones e service worker | Instalação opcional e mensagem offline |

## Estrutura do repositório

| Caminho | Conteúdo |
|---|---|
| [`apps/web`](apps/web) | Interface React, mapa, páginas públicas, áreas autenticadas e arquivos da PWA |
| [`apps/api`](apps/api) | API REST, regras de negócio e testes unitários |
| [`apps/api/prisma`](apps/api/prisma) | Esquema e migrações do PostgreSQL |
| [`tests`](tests) | Testes de ponta a ponta do Playwright |
| [`scripts`](scripts) | Execução de testes de integração, backup e restauração |
| [`ops`](ops) | Configuração do Nginx |
| [`.github/workflows/testes.yml`](.github/workflows/testes.yml) | Verificação automatizada em pushes e pull requests |

## Arquitetura

```mermaid
flowchart LR
    P[Browsers e PWA] -->|HTTPS| W[Frontend Vite e proxy]
    W -->|REST e rotas curtas| A[NestJS]
    P -->|Mapa aberto pelo usuário| M[Tiles OpenStreetMap]
    A --> D[(PostgreSQL e Prisma)]
    A -->|WebP processado| R[Cloudflare R2 privado]
    A --> E[SMTP]
```

O backend é um monólito modular com módulos de autenticação, publicações, avistamentos e reencontros, correspondências, adoção, contatos, mídia, notificações, moderação e administração. Ocorrências e adoção compartilham a tabela de publicação e o fluxo de revisão. Um discriminador, as restrições do banco e os endpoints separados preservam a diferença entre seus estados. A adoção exige um novo anúncio e uma declaração de responsabilidade. A validação usa DTOs Zod no NestJS, em continuidade com os outros portais comunitários.

O servidor combina autorização por papel e por vínculo com o recurso. Proprietários editam seus registros. Participantes têm acesso às respectivas mensagens, e a moderação só consulta mensagens denunciadas. Respostas públicas usam campos selecionados e nunca incluem o usuário interno, contatos privados ou detalhes de avistamentos. Coordenadas públicas vêm de centros de bairro arredondados, e uma referência adicional pode ser descrita no relato privado.

A publicação é moderada antes de aparecer. As fotos são validadas pelo formato decodificado, limitadas a 5 MB e recodificadas como WebP. O servidor grava a imagem e a miniatura em um bucket privado e entrega cada derivada conforme a visibilidade atual. Fotos de avistamentos permanecem privadas. Originais não são persistidos. Um processo periódico remove arquivos órfãos ou marcados para exclusão.

O motor de correspondências compara espécie, datas, região e atributos. Pontuação e cobertura aparecem separadamente. Uma chave composta impede pares duplicados e as notificações têm chaves de deduplicação. A declaração de um reencontro vinculado encerra inicialmente o caso da pessoa que declarou. A segunda pessoa pode confirmar e encerrar seu próprio caso. O banco guarda um único evento. Para adoções, bloqueio transacional e índice parcial impedem duas reservas ativas para o mesmo animal.

A rotina periódica do NestJS verifica expiração, lembretes e reservas. O processo também verifica os prazos nas operações, e usa bloqueio no banco para que múltiplas instâncias não repitam a mesma mudança. O service worker guarda somente a página de indisponibilidade offline. A rota curta `/p/PN-…` gera metadados Open Graph e abre a página pública atualizada.

## Verificar

```sh
npm run generate
npm run typecheck
npm test
npx playwright install chromium
npm run test:e2e
```

O executor Playwright cria um banco temporário a partir da conexão PostgreSQL local, aplica migrações, popula dados fictícios e levanta os serviços em portas separadas. Para um banco administrado sem permissão de criação, defina `PET_NOVA_TEST_DATABASE_URL` com a URL de um banco vazio e exclusivo. Defina `PLAYWRIGHT_CHROME_PATH` para usar um Chrome instalado.

## Implantar

O frontend e a API usam o mesmo domínio com proxy em `/api/` e `/p/`. O arquivo [`compose.prod.yaml`](compose.prod.yaml) define os contêineres da API, do Nginx e das operações de banco. Configure um proxy HTTPS e ajuste `TRUST_PROXY_HOPS` à topologia. Defina `WEB_URL` e `WEB_ORIGIN` com a origem pública HTTPS, `DEMO_MODE=false`, `MAIL_MODE=smtp`, `STORAGE_DRIVER=r2` e um `JWT_SECRET` exclusivo. Preencha a conexão com o PostgreSQL, os dados do servidor SMTP e as credenciais do bucket R2 privado no `.env` da implantação.

1. Conecte o PostgreSQL de produção e execute `docker compose -f compose.prod.yaml run --build --rm operations` para aplicar as migrações.
2. Configure temporariamente `BOOTSTRAP_ADMIN_EMAIL` e `BOOTSTRAP_ADMIN_PASSWORD` e execute `docker compose -f compose.prod.yaml run --rm operations npm run db:seed`. Remova a senha de bootstrap após provisionar a conta.
3. Em `STAFF_MFA_KEYS`, cadastre uma chave aleatória Base32 de 32 caracteres por e-mail de operador. Provisione cada chave de modo seguro em um aplicativo TOTP com SHA-1, seis dígitos e intervalo de 30 segundos. O login de operadores exige o código em produção. [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238)
4. Execute `docker compose -f compose.prod.yaml up -d --build api web` e confira saúde, e-mail, mapa, autorização de arquivos e autenticação de operadores.

Em outra infraestrutura, preserve o fallback das rotas da SPA e os proxies de API e compartilhamento. Caso altere `VITE_MAP_TILE_URL`, ajuste a atribuição e permita o novo domínio na CSP do Nginx. Os tiles são carregados sob demanda com atribuição visível. [Política de tiles do OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/)

## Backup e recuperação

Agende `npm run db:backup -- caminho/arquivo.dump` diariamente e armazene o backup protegido fora da instância. Os scripts usam `pg_dump` e `pg_restore` no PATH ou em `PG_BIN`. Faça cópia coordenada do bucket R2, ou de `.local/media` para ambientes de demonstração, porque o banco mantém apenas as referências.

Para testar a restauração, crie um banco PostgreSQL vazio separado, configure `PET_NOVA_RESTORE_DATABASE_URL` e execute `npm run db:restore -- caminho/arquivo.dump`. Confira a contagem de publicações e migrações e o vínculo com as imagens. A meta de 24 h de RPO e 8 h de RTO deve ser medida no ambiente do piloto.

## Configuração do piloto

Os centros de bairro da demonstração são aproximados e precisam de conferência local antes do uso real. O cadastro administrativo pode atualizá-los e publicar canais oficiais após revisão. Os tipos de anúncio e a taxonomia inicial de cães e gatos são controlados pelo aplicativo. Prazos, pesos e limiares da correspondência são ajustáveis no painel.

Antes da abertura, valide o responsável pelo tratamento de dados, o aviso de privacidade, os prazos de retenção de mensagens e ocorrências, os canais e procedimentos de moderação, as fotos, a compatibilidade móvel e as metas de desempenho e disponibilidade. Campanhas, transporte voluntário, diretório e push ficam na fase 2 da especificação.
