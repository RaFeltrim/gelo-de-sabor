# Gelo de Sabor — Controle de Estoque

Sistema de controle de estoque de gelo de sabor: **Pedro produz, Gustavo vende, Rafa administra.**

Site estático publicado no GitHub Pages. Sem backend e sem banco de dados no servidor: os dados ficam salvos no aparelho de quem usa (localStorage), com exportação e importação para sincronizar entre aparelhos.

**Site:** https://rafeltrim.github.io/gelo-de-sabor/

---

## Visão geral

Pedro e Gustavo compraram uma máquina de fazer gelo de sabor. Pedro fabrica os gelos e aumenta o estoque; Gustavo vende os gelos e diminui o estoque; Rafa acompanha tudo como administrador.

- **Sabores** (por unidade, por gelo): Morango, Melancia, Maracujá, Coco, Maçã Verde.
- **Estoque inicial:** zero. Não há inventário inicial.
- **Produção:** soma ao estoque do sabor.
- **Venda:** subtrai do estoque do sabor. Não é possível vender mais do que há em estoque.
- **Preços:** R$ 1,50 no varejo (até 30 unidades) e R$ 1,00 no atacado (a partir de 31 unidades). O preço é aplicado automaticamente conforme a quantidade, e os dois preços e o limite de 30 unidades podem ser alterados por qualquer usuário.

## Atores

| Ator | Papel |
| --- | --- |
| Pedro | Produção. Tela inicial padrão: Produção. |
| Gustavo | Venda. Tela inicial padrão: Venda. |
| Rafa | Administrador (oculto no login). Tela inicial padrão: Dashboard. Vê também a aba Admin. |

Pedro e Gustavo veem as mesmas três telas — Dashboard (principal, com estatísticas), Produção e Venda — e os dois podem produzir e vender, cada um na sua conta, caso invertam os papéis. O Rafa, além dessas três, vê a aba Admin (relatórios, correção de estoque, sincronização e cadastro de sabor).

## Como usar

1. Abra o site e escolha seu perfil na tela de login.
2. Pedro e Gustavo aparecem na tela de login. O Rafa **não** aparece: para entrar como Rafa, toque em “Entrar com outro usuário” e digite o usuário `Rafa`.
3. Digite sua senha e toque em Entrar.
4. No Dashboard, veja o estoque por sabor, o que foi produzido e vendido hoje e a receita do dia.
5. Em Produção, registre a fabricação. Em Venda, registre a venda — o preço e o total aparecem antes de confirmar.
6. Para sincronizar entre aparelhos, use Exportar JSON em um aparelho e Importar JSON no outro (aba Admin).

## Login e segurança — leia com atenção

- O login é um bloqueio por perfil **neste aparelho**. Não é segurança de servidor.
- As senhas **não** estão neste repositório, em texto claro ou em qualquer arquivo. O site compara apenas hashes SHA-256 (`app.js`).
- As senhas são de conhecimento apenas de cada usuário. Se uma senha for esquecida, o Rafa define uma nova e atualiza o hash correspondente em `app.js`.
- Quem tiver o link do site consegue abrir a tela de login, mas sem a senha não entra na conta de outra pessoa — ainda assim, este não é um sistema com autenticação de servidor. Não use para dados sensíveis.

## Limitação importante — GitHub Pages é estático

O GitHub Pages não tem backend compartilhado. Isso significa:

- Uma venda feita no celular do Gustavo **não** atualiza o celular do Pedro em tempo real.
- Cada aparelho tem sua própria cópia dos dados.
- Para manter os aparelhos sincronizados, exporte o JSON em um aparelho e importe no outro, com frequência.
- O estoque compartilhado em tempo real vive no aplicativo do Muse (Controle de Estoque — Gelo de Sabor), que tem banco de dados. A versão do GitHub Pages é o site público/documentado do sistema.

## Estrutura do repositório

```
gelo-de-sabor/
├── index.html              # Tela de login + Dashboard + Produção + Venda + Admin
├── app.js                  # Regras: login (hash SHA-256), estoque, preços, relatórios
├── styles.css              # Design tokens (Motor Rams / Anti-AI-Slop)
├── .nojekyll               # GitHub Pages serve os arquivos como estão
├── README.md               # Você está aqui
└── docs/
    ├── historias-de-usuario.md   # HU01–HU08
    ├── casos-de-uso.md           # UC01–UC08 + descrições textuais
    ├── casos-de-uso.puml         # Diagrama de casos de uso (PlantUML)
    ├── componentes.puml          # Diagrama de componentes (PlantUML)
    └── classes-preliminares.puml # Diagrama de classes preliminar (PlantUML)
```

## Documentação APOO

A modelagem segue o processo da disciplina SSC0124 — Análise e Projeto Orientados a Objetos (ICMC/USP), o mesmo método do repositório `usp-apoo-2026`: histórias de usuário, casos de uso, descrições textuais, componentes e classes preliminares. O conteúdo aqui é só do Gelo de Sabor — nada do projeto ClickBus.

| Artefato | Arquivo |
| --- | --- |
| Histórias de usuário (HU01–HU08) | `docs/historias-de-usuario.md` |
| Casos de uso (UC01–UC08) e descrições textuais | `docs/casos-de-uso.md` |
| Diagrama de casos de uso | `docs/casos-de-uso.puml` |
| Diagrama de componentes | `docs/componentes.puml` |
| Diagrama de classes preliminar | `docs/classes-preliminares.puml` |

## Design — Motor Rams (Anti-AI-Slop)

A interface segue a skill `ui-ux-rams-auditor` do `feltrim-agents-onion-private` (Regra 50): tokens escuros zinco/carbono (`#09090b`, `#121215`, `#18181b`), acento `#3b82f6`, sem gradientes roxo/índigo/magenta, sem sombras difusas, sem emojis como ícones (somente SVG de traço fino), `tabular-nums` em todos os números e preços, contraste WCAG 2.1 AA, alvos de toque de no mínimo 44px e os 4 estados de UX (loading, empty, error com retry, success). Meta de auditoria: Rams >= 80/100, zero violações anti-slop críticas.

## Publicação (GitHub Pages)

- Branch: `main`, pasta: raiz (`/`).
- O site é servido em https://rafeltrim.github.io/gelo-de-sabor/
- Não há passo de build: `index.html`, `app.js` e `styles.css` são servidos como estão.

## Licença

Uso interno — Pedro, Gustavo e Rafa.
