# Gelo de Sabor — Controle de Estoque

Sistema de controle de estoque de gelo de sabor: **Pedro produz, Gustavo vende, Rafa administra.**

Site publicado no Vercel, com banco de dados compartilhado no Supabase (tempo real). Uma venda feita no celular do Gustavo atualiza o celular do Pedro na hora, e vice-versa.

**Site:** https://gelo-de-sabor.vercel.app/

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
6. O estoque é compartilhado: uma venda ou produção em um aparelho aparece nos outros em tempo real. Exportar/Importar JSON (aba Admin) serve como backup.
7. Sem conexão, o app usa os dados salvos no aparelho e envia os movimentos pendentes quando a conexão voltar.

## Login e segurança

- O login é **Supabase Auth** (autenticação de servidor): cada perfil tem um e-mail
  interno (`pedro@`, `gustavo@` e `rafael@gelo-de-sabor.com.br`) e sua senha, criada
  no dashboard do Supabase. Nenhuma senha nem hash fica neste repositório.
- A sessão fica salva no aparelho; sair pelo botão de logout encerra a sessão.
- Senha esquecida: o Rafa redefine no dashboard (Authentication → Users), sem
  precisar mexer no código.

## Segurança — RLS

- As tabelas `flavors`, `movements` e `settings` têm **Row Level Security** com
  políticas só para usuários autenticados: sem login, a chave anon (pública, do
  cliente) não lê nem escreve nada. O SQL está em `supabase/rls.sql`.
- Ordem ao recriar o projeto: criar os 3 usuários no dashboard, publicar o
  frontend, testar o login dos três e só então rodar `supabase/rls.sql`.
