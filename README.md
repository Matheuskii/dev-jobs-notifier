# dev-jobs-notifier

O bot reúne vagas de entrada de nove fontes e envia até dez alertas por rodada no Telegram. Cada alerta mostra as habilidades encontradas, a pontuação e o currículo sugerido. O histórico evita repetir o mesmo anúncio quando ele aparece em várias buscas de uma fonte.

## Cobertura da busca

| Fonte | O que o bot consulta por rodada |
| --- | --- |
| [GitHub](https://github.com/backend-br/vagas/issues) | Até 100 issues abertas de backend-br/vagas |
| [Gupy](https://portal.gupy.io/) | 16 termos de busca, até duas páginas por termo |
| [Vagas.com](https://www.vagas.com.br/) | Oito buscas por área e cidade |
| InfoJobs e Catho | Páginas públicas de empresas no Pandapé, 12 no domínio do InfoJobs e 6 no da Catho |
| SmartRecruiters | Até 100 anúncios brasileiros por empresa em cinco páginas de carreira |
| Greenhouse, Lever e Ashby | Respectivamente 6, 4 e 4 páginas de carreira com vagas no Brasil |

Ao todo, o bot consulta 37 páginas de empresas, incluindo as do Pandapé. A seleção está em [portals.ts](src/sources/portals.ts), [smartrecruiters.ts](src/sources/smartrecruiters.ts) e [companies.ts](src/sources/companies.ts). Para limitar o tráfego, o bot abre até quatro anúncios com título compatível por página de resultados do Vagas.com ou do Pandapé. Anúncios sem data de publicação verificável ficam de fora.

O comando `/ajuda` dá acesso aos portais InfoJobs e Catho e a buscas prontas no Google. Esses links abrem no navegador e não aplicam os filtros do bot. A coleta automática cobre somente as páginas selecionadas desses dois portais. O projeto dispensa API de IA e serviços pagos.

## Primeira execução

Na raiz do projeto, com **Node.js 26** e npm, execute uma prévia sem credenciais do Telegram.

```bash
npm ci
npm run typecheck
npm test
npm run dry-run
```

Os testes usam dados locais e respostas simuladas. A prévia consulta as fontes reais, mostra até dez vagas ainda não enviadas e imprime os totais de cada fonte. Ela preserva o histórico e não envia mensagens. A quantidade de vagas varia a cada consulta.

## Como as vagas são escolhidas

| Perfil | Exemplos de termos da área | Currículo sugerido |
| --- | --- | --- |
| Backend | Java, Spring, back-end | Backend Java |
| Suporte | Help desk, suporte técnico, assistente de TI | Suporte de TI |
| Aprendiz | Aprendiz | Jovem Aprendiz Administração |

Os termos de busca e as habilidades estão em [src/profiles.ts](src/profiles.ts). O programa compara palavras inteiras, sem distinguir acentos ou maiúsculas. Por exemplo, JavaScript não corresponde a Java.

```mermaid
flowchart TD
    GH["GitHub, Gupy e Vagas.com"] --> U["Unificar por fonte e ID"]
    PP["InfoJobs e Catho via Pandapé"] --> U
    CP["Demais páginas de carreira"] --> U
    U --> F["Filtrar e pontuar por perfil"]
    F --> R["Ordenar e selecionar até 10 inéditas"]
    H[("Histórico")] --> R
    R --> D{"Simulação?"}
    D -->|Sim| P["Mostrar prévia"]
    D -->|Não| T["Enviar uma vaga ao Telegram"]
    T -->|Envio confirmado| H
```

- **Prazo e nível.** A vaga precisa ter até 30 dias, prazo ainda válido e nível de entrada no título ou nas etiquetas. Um título como “Júnior/Pleno” passa pelo filtro. “Java Sênior” é descartado mesmo que uma etiqueta indique “Júnior”.
- **Experiência.** O bot procura requisitos no título, nas etiquetas e na descrição. Descarta pedidos como “experiência com suporte técnico” e “seis meses de experiência”. Mantém indicações como “sem experiência”, “desejável” e “será um diferencial”. A ausência de uma exigência no texto não garante que a empresa aceite candidatos sem experiência.
- **Exclusividade para PcD.** A busca manual e os alertas descartam anúncios com expressões como “exclusiva PcD” ou “somente para pessoas com deficiência” no título, na descrição ou nas etiquetas. Anúncios abertos a todos continuam na busca mesmo quando mencionam inclusão de PcD.
- **Área.** O termo deve aparecer no título. No GitHub, as etiquetas também contam. O corpo do anúncio pode acrescentar habilidades à pontuação.
- **Localização.** Para vagas presenciais e híbridas, as cidades aceitas são Osasco, São Paulo, Barueri e Carapicuíba. Se faltar a cidade, essas modalidades são descartadas no GitHub e aceitas nas demais fontes. Vagas remotas ou de modalidade desconhecida passam pelo filtro geográfico.

### Pontuação

| Critério | Pontos |
| --- | ---: |
| Nível de entrada | 30 |
| Área do perfil | 30 |
| Habilidades distintas no título ou na descrição | 5 por habilidade, até 30 |
| Trabalho remoto ou cidade aceita | 10 |

Uma vaga remota de Java Júnior que pede SQL e Git soma **85 pontos**. Java, SQL e Git contam uma vez cada. Se mais de um perfil servir, vence a maior pontuação. Em empate, prevalece a ordem dos perfis na tabela. A nota define a ordem de envio. As vagas além do limite podem entrar na próxima execução se continuarem disponíveis e atenderem aos filtros.

## Configurar o Telegram

1. Abra o [BotFather](https://t.me/BotFather), envie `/newbot` e siga as instruções para escolher o nome e o identificador do bot.
2. Na raiz do projeto, crie `.env` a partir de [.env.example](.env.example) se ainda não existir. Preencha `TELEGRAM_BOT_TOKEN` com o token fornecido pelo BotFather. Mantenha esse arquivo fora do Git.
3. Abra uma conversa privada com o novo bot e envie `/start`. Para descobrir o identificador, execute o comando abaixo em Bash. Ele consulta [getUpdates](https://core.telegram.org/bots/api#getupdates) e mostra apenas os IDs das conversas privadas com essa mensagem.

```bash
node --env-file=.env --input-type=module <<'NODE'
const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error("Preencha TELEGRAM_BOT_TOKEN no .env.");
try {
  const response = await fetch("https://api.telegram.org/bot" + token + "/getUpdates");
  const data = await response.json();
  if (!data.ok) throw new Error();
  for (const { message } of data.result) {
    if (message?.chat.type === "private" && message.text === "/start") {
      console.log(message.chat.id);
    }
  }
} catch {
  console.error("Não foi possível consultar o Telegram. Confira o token e a conexão.");
  process.exitCode = 1;
}
NODE
```

4. Salve o ID da sua conversa em `TELEGRAM_CHAT_ID`. Se não aparecer nenhum ID, envie `/start` novamente e confira se outro programa está consumindo as atualizações. O token `GITHUB_TOKEN` é opcional na máquina local.
5. Para enviar alertas reais e atualizar [data/seen.json](data/seen.json), execute `npm start`. Cada chamada faz uma rodada de busca.

## Bot local

Com o arquivo `.env` configurado, execute `npm run bot` na raiz do projeto. Mantenha o terminal aberto e envie um dos comandos abaixo no chat indicado por `TELEGRAM_CHAT_ID`. Para encerrar o processo, use Ctrl+C.

| Comando | Resposta |
| --- | --- |
| `/ajuda` | Mostra os três comandos e os atalhos de busca manual. |
| `/perfil` | Lista os currículos, os termos de área, as cidades e o limite de idade dos anúncios. |
| `/vagas` | Faz uma nova busca e mostra até cinco vagas por ordem de pontuação, uma por mensagem. |

Ao receber `/vagas`, o bot responde “calma parsa 2 seconds” antes de consultar as fontes. O tempo da busca varia. O bot ignora repetições de `/vagas` por 15 segundos a partir do início do processamento ou até terminar de enviar os resultados, o que durar mais. Para `/ajuda` e `/perfil`, o intervalo mínimo entre pedidos iguais é de 3 segundos. Os intervalos são independentes e ficam na memória do processo.

A consulta manual inclui vagas já enviadas e preserva o histórico dos alertas. Quando uma fonte falha, o bot informa que a busca foi parcial. Mensagens de outros chats são ignoradas.

O bot consulta [getUpdates](https://core.telegram.org/bots/api#getupdates) por long polling. Mantenha uma única instância por token e verifique se não há um webhook ativo. O envio agendado de alertas funciona com o bot local desligado.

## GitHub Actions

O workflow [CI](.github/workflows/ci.yml) roda em pushes e pull requests. Ele instala as dependências com `npm ci`, verifica os tipos e executa os testes sem credenciais do Telegram.

Para habilitar os alertas no repositório que contém os workflows, configure os [segredos do GitHub Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).

1. Abra **Settings → Secrets and variables → Actions → New repository secret**.
2. Crie `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` separadamente, com os valores usados no arquivo local. O GitHub fornece `GITHUB_TOKEN` automaticamente.
3. Verifique se as regras da branch permitem que o workflow grave o histórico. Em **Actions → Notify → Run workflow**, selecione a branch padrão para iniciar uma rodada real.

O workflow [Notify](.github/workflows/notify.yml) usa o cron `17 */3 * * *`, a cada três horas no minuto 17 em UTC. Ele repete as verificações da CI antes do envio. As execuções usam o mesmo grupo de concorrência para preservar a rodada em andamento. Ao final de uma rodada não cancelada, o workflow grava e publica apenas o histórico se ele mudou, inclusive após falha parcial.

## Decisões técnicas

- O Node 26 executa TypeScript diretamente. O compilador verifica os tipos sem gerar JavaScript. O projeto usa apenas recursos nativos em produção.
- As consultas rodam com `Promise.allSettled`. Se uma fonte falhar, as demais ainda podem gerar alertas. O código de saída 1 sinaliza a falha. Nas consultas, cada tentativa tem limite de 15 segundos, com até duas novas tentativas para erros de rede, HTTP 429 ou 5xx.
- O histórico usa a chave `fonte:id` e a última data de aparição em UTC. Uma vaga nova só entra após confirmação do Telegram. A gravação usa arquivo temporário e renomeação. Um histórico inválido interrompe a execução para preservar os dados. Registros ausentes por 90 dias expiram.
- Cada processo aguarda pelo menos 1,1 segundo entre respostas consecutivas e respeita o tempo indicado pelo Telegram em caso de limite de requisições.

## Limitações

- A Gupy usa um endpoint não documentado, sujeito a mudanças. A busca consulta até duas páginas por termo. O GitHub fornece até 100 issues abertas por rodada.
- Anúncios com IDs diferentes podem representar a mesma vaga. Os filtros de experiência e exclusividade dependem do texto disponível e podem errar quando o anúncio é ambíguo ou omite requisitos. Confira o anúncio antes de se candidatar.
- Cada cópia do repositório usa seu próprio histórico. Rodar envios locais e agendados com históricos diferentes pode repetir alertas.
- O [agendamento do GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) usa a branch padrão e pode atrasar. Em repositórios públicos, o GitHub desativa os agendamentos após 60 dias sem atividade no repositório.

## Próximos passos

Antes de ativar o agendamento, confira uma prévia com `npm run dry-run` e teste os três comandos no chat configurado. Depois da primeira execução do workflow, compare os totais com os alertas recebidos e confira a atualização do histórico.
