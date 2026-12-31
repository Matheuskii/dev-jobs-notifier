# dev-jobs-notifier

O bot reúne vagas de entrada de nove fontes e envia até dez alertas por rodada no Telegram. Cada alerta mostra as habilidades encontradas, a pontuação e o currículo sugerido. O histórico evita repetir anúncios já enviados. O mesmo código de seleção atende ao Telegram na Azure, ao webhook na Render e aos alertas do GitHub Actions.

## Cobertura da busca

| Fonte | O que o bot consulta por rodada |
| --- | --- |
| [GitHub](https://github.com/backend-br/vagas/issues) | Até 100 issues abertas de backend-br/vagas |
| [Gupy](https://portal.gupy.io/) | 24 termos de busca, até duas páginas por termo |
| [Vagas.com](https://www.vagas.com.br/) | Oito buscas por área e cidade |
| InfoJobs e Catho | Páginas públicas de empresas no Pandapé, 12 no domínio do InfoJobs e 6 no da Catho |
| SmartRecruiters | Até 100 anúncios brasileiros por empresa em cinco páginas de carreira |
| Greenhouse, Lever e Ashby | Respectivamente 6, 4 e 4 páginas de carreira com vagas no Brasil |

Ao todo, o bot consulta 48 páginas de empresas, incluindo as do Pandapé e 11 páginas diretas na Gupy. A seleção está em [discovery.ts](src/sources/discovery.ts), [portals.ts](src/sources/portals.ts), [smartrecruiters.ts](src/sources/smartrecruiters.ts) e [companies.ts](src/sources/companies.ts). Para limitar o tráfego, o bot abre até quatro anúncios com título compatível por página de resultados do Vagas.com ou do Pandapé. Anúncios sem data de publicação verificável ficam de fora.

O comando `/ajuda` dá acesso aos portais InfoJobs e Catho e a buscas prontas no Google. Esses links abrem no navegador e não aplicam os filtros do bot. A coleta automática cobre somente as páginas selecionadas desses dois portais. A busca complementar usa o [Tavily](https://www.tavily.com/) sem chave, com uma consulta a cada três horas por processo, sujeita a limites. O bot alterna termos de vagas e manchetes públicas. Só aceita endereços de anúncios da Gupy e consulta a publicação original. Se o serviço falhar, os portais continuam funcionando.

### Como o bot usa notícias e votos

Um classificador local Naive Bayes ordena manchetes do Google Notícias dos últimos dez dias. Uma notícia pode orientar a busca e aparecer como contexto quando a empresa e a função correspondem a um anúncio público. O bot verifica também a cidade quando reconhece uma das cidades do perfil na manchete. Uma notícia isolada nunca vira vaga. Nenhum currículo, voto ou dado do Telegram participa das consultas externas.

Antes do envio, o bot descarta links com prazo vencido, HTTP 404 ou 410 e anúncios reconhecidos como encerrados. Quando não consegue confirmar a abertura de uma vaga dos portais, avisa na mensagem. Os motivos da recomendação e os pontos de atenção vêm de regras locais aplicadas ao anúncio.

Os botões 👍 e 👎 ajustam a ordem da próxima consulta `/vagas` usando os cinco votos mais semelhantes por perfil, cidade, modalidade, empresa e habilidades. Tocar de novo na mesma vaga substitui o voto. As exclusões do perfil continuam valendo. Os alertas do GitHub Actions usam apenas a pontuação geral, pois a rede privada da Render fica fora do alcance do workflow.

Para guardar até 200 votos, defina `FEEDBACK_HOST` com o nome interno de um Key Value na mesma região da Render, porta 6379, sem expor o serviço à internet. Os códigos de preferência expiram após 90 dias sem votos. Reiniciar o próprio Key Value gratuito pode apagar os votos. Sem conexão, as preferências ficam na memória do bot.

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
    GH["GitHub, Gupy e Vagas.com"] --> U["Agrupar por fonte e ID"]
    PP["InfoJobs e Catho via Pandapé"] --> U
    CP["Demais páginas de carreira"] --> U
    U --> F["Filtrar e pontuar por perfil"]
    F --> R["Ordenar, remover duplicatas e selecionar até 10 inéditas"]
    H[("Histórico")] --> R
    R --> D{"Simulação?"}
    D -->|Sim| P["Mostrar prévia"]
    D -->|Não| T["Enviar uma vaga ao Telegram"]
    T -->|Envio confirmado| H
```

- **Prazo e nível.** A vaga precisa ter até 30 dias, prazo ainda válido e nível de entrada no título ou nas etiquetas. O filtro também reconhece auxiliar, assistente e suporte N1. Um título como “Júnior/Pleno” passa pelo filtro. “Java Sênior” é descartado mesmo que uma etiqueta indique “Júnior”.
- **Experiência.** O bot procura requisitos no título, nas etiquetas e na descrição. Descarta pedidos como “experiência com suporte técnico” e “seis meses de experiência”. Mantém indicações como “sem experiência”, “desejável” e “será um diferencial”. A ausência de uma exigência no texto não garante que a empresa aceite candidatos sem experiência.
- **Exclusividade para PcD.** A busca manual e os alertas descartam anúncios com expressões como “exclusiva PcD” ou “somente para pessoas com deficiência” no título, na descrição ou nas etiquetas. Anúncios abertos a todos continuam na busca mesmo quando mencionam inclusão de PcD.
- **Área.** O termo deve aparecer no título. No GitHub, as etiquetas também contam. Para desenvolvimento de sistemas ou software, a descrição também pode confirmar tecnologias de backend. O bot prioriza aprendizagem administrativa e de TI, descarta outras áreas identificadas e rejeita bancos de talentos e trabalhos freelance indicados no título. As habilidades encontradas acrescentam pontos.
- **Localização.** Para vagas presenciais e híbridas, as cidades aceitas são Osasco, São Paulo, Barueri e Carapicuíba. Se faltar a cidade, essas modalidades são descartadas no GitHub e aceitas nas demais fontes. Vagas remotas ou de modalidade desconhecida passam pelo filtro geográfico.

- **Horário e escolaridade.** O bot descarta anúncios que indicam apenas turnos noturnos ou jornadas que alcançam as 19h ou atravessam a madrugada. Mantém opções diurnas e vagas sem horário informado. Procura exigências de formação superior concluída. Confira a matrícula exigida por cada estágio e os turnos disponíveis na página original.

### Pontuação

| Critério | Pontos |
| --- | ---: |
| Nível de entrada | 30 |
| Área do perfil | 30 |
| Habilidades distintas no título ou na descrição | 5 por habilidade, até 30 |
| Trabalho remoto ou cidade aceita | 10 |

Uma vaga remota de Java Júnior que pede SQL e Git soma **85 pontos** antes dos ajustes de prioridade, incluindo quatro pontos extras pelo trabalho remoto. Java, SQL e Git contam uma vez cada. Se mais de um perfil servir, vence a maior pontuação. Em empate, prevalece a ordem dos perfis na tabela. A nota define a ordem de envio e anúncios mais recentes desempatam. Os pontos refletem os termos identificados, sem estimar a chance de contratação. As vagas além do limite podem entrar na próxima execução se continuarem disponíveis e atenderem aos filtros.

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
| `/perfil` | Resume as áreas profissionais, a disponibilidade e os filtros. |
| `/vagas` | Mostra até cinco oportunidades por página, uma por mensagem. |

Cada mensagem mostra trechos das atividades e dos requisitos, benefícios, salário e horário quando identificados, a fonte, as datas, a pontuação e o currículo sugerido. **Ver vaga e se candidatar** abre o anúncio completo. **Ver mais vagas** aparece na última mensagem quando há outra página. O bot confirma o toque sem esperar pelos portais. Dois toques no mesmo botão não avançam duas páginas na mesma sessão. Se a confirmação falhar, a busca continua.

Em uma nova consulta, o bot responde “calma parsa 2 seconds” antes de buscar. O tempo da busca varia. A consulta manual aguarda até 25 segundos pelas fontes e aproveita as que responderam. Os resultados ficam em memória por cinco minutos, ou 30 segundos em uma consulta parcial. Repetir `/vagas` nesse intervalo volta à primeira página. Esse prazo curto vale para repetir o comando. **Ver mais vagas** mantém a sequência por cinco minutos mesmo quando a busca foi parcial. Depois disso, o bot atualiza os resultados e pula as vagas já apresentadas na sessão. Se o servidor reiniciar, o botão permite retomar a partir do identificador da última vaga ou da posição anterior. Mudanças na ordem ou na disponibilidade podem alterar essa retomada.

Após cinco minutos sem interação depois de uma consulta de vagas ou de perfil, o bot envia uma única cópia silenciosa de `/ajuda`. Um novo comando ou um voto durante a consulta reinicia a contagem. Pedir `/ajuda` cancela o lembrete. O Telegram não informa quando a pessoa fecha a conversa. O temporizador fica na memória e uma reinicialização pode cancelar o lembrete. As vagas e os botões continuam no chat.

O bot ignora repetições de `/vagas` por 15 segundos a partir do início do processamento ou até terminar de enviar os resultados, o que durar mais. Para `/ajuda` e `/perfil`, o intervalo mínimo entre pedidos iguais é de 3 segundos. Os intervalos são independentes e ficam na memória do processo.

A consulta manual inclui vagas já enviadas e preserva o histórico dos alertas. Quando uma fonte falha, o bot informa que a busca foi parcial. Mensagens de outros chats são ignoradas.

O bot consulta [getUpdates](https://core.telegram.org/bots/api#getupdates) por long polling. Mantenha uma única instância por token e verifique se não há um webhook ativo. O envio agendado de alertas funciona com o bot local desligado.

## Webhook na Render

A configuração em [render.yaml](render.yaml) prepara um serviço web gratuito com Node 26. A busca por comandos roda nesse serviço. Os alertas continuam no GitHub Actions e o histórico permanece no repositório.

1. No painel da Render, crie um **Blueprint** vinculado à branch `main` e confirme o plano **Free**. Informe `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` nos campos privados. Na primeira implantação, use `REGISTER_WEBHOOK=false`. O Blueprint gera `WEBHOOK_SECRET`. O token pessoal do GitHub é dispensável.
2. Verifique se `GET /healthz` retorna `ok`. O servidor escuta em `0.0.0.0` na porta `PORT`. Enquanto o registro estiver desativado, a instância em polling continua atendendo na Azure.
3. Para migrar, encerre o processo de polling na Azure. Altere `REGISTER_WEBHOOK` para `true` na Render e reimplante. O servidor registra `RENDER_EXTERNAL_URL` com a rota `/telegram` e registra a confirmação do Telegram no log. Fora da Render, use `WEBHOOK_URL` com a origem HTTPS, sem caminho. Use um segredo aleatório de ao menos 32 caracteres.
4. Confira `/ajuda`, `/perfil` e `/vagas` no chat autorizado. Para voltar à Azure, primeiro suspenda o serviço ou desative `REGISTER_WEBHOOK` e aguarde a nova implantação. Na Azure, execute `npm run webhook:disable` e depois `npm run bot`. O comando de retorno preserva as atualizações pendentes.

Para testar o servidor em uma máquina local, configure um segredo de teste e mantenha `REGISTER_WEBHOOK=false`. Execute `npm run webhook` e consulte `http://localhost:10000/healthz`. Os testes automatizados simulam o registro e a remoção, sem alterar o bot real.

O endpoint aceita somente requisições POST autenticadas com o cabeçalho de segredo do Telegram. A aplicação transforma o segredo da Render em base64url para o registro. Responde ao Telegram antes da busca e processa os comandos em sequência. As últimas 512 atualizações ficam na memória para evitar reprocessamento. Uma reinicialização pode interromper comandos em andamento.

O [plano gratuito da Render](https://render.com/docs/free) entra em repouso após 15 minutos sem tráfego recebido. O primeiro comando pode demorar cerca de um minuto a mais. O serviço não faz requisições artificiais para permanecer ativo. Consulte também a [documentação de webhooks do Telegram](https://core.telegram.org/bots/api#setwebhook).

## GitHub Actions

O workflow [CI](.github/workflows/ci.yml) roda em pushes e pull requests. Ele instala as dependências com `npm ci`, verifica os tipos e executa os testes sem credenciais do Telegram.

Para habilitar os alertas no repositório que contém os workflows, configure os [segredos do GitHub Actions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-secrets).

1. Abra **Settings → Secrets and variables → Actions → New repository secret**.
2. Crie `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID` separadamente, com os valores usados no arquivo local. O GitHub fornece `GITHUB_TOKEN` automaticamente.
3. Verifique se as regras da branch permitem que o workflow grave o histórico. Em **Actions → Notify → Run workflow**, selecione a branch padrão para iniciar uma rodada real.

O workflow [Notify](.github/workflows/notify.yml) inicia uma rodada a cada três horas no minuto 17 e prevê uma segunda tentativa no minuto 47 da mesma hora. Após a entrega, o histórico guarda o identificador da rodada em `lastDelivery` para evitar um novo envio. Se nenhuma vaga nova for enviada na primeira tentativa, a segunda ainda poderá encontrar oportunidades. As duas tentativas dependem do agendador do GitHub. Alterações no próprio arquivo do workflow acionam uma verificação automática do chat privado e uma simulação sem envio. Às 12h17 UTC (9h17 em Brasília), a rodada envia uma mensagem com até três vagas novas ou informa que não encontrou novidades. As outras sete rodadas e os disparos manuais usam alertas individuais. Para simular o resumo sem enviar mensagens, execute `DAILY_DIGEST=true npm run dry-run`. Ele repete as verificações da CI antes do envio. As execuções usam o mesmo grupo de concorrência para preservar a rodada em andamento. Ao final de uma rodada não cancelada, o workflow grava e publica apenas o histórico se ele mudou, inclusive após falha parcial.

## Decisões técnicas

- O Node 26 executa TypeScript diretamente. O compilador verifica os tipos sem gerar JavaScript. O projeto usa apenas recursos nativos em produção.
- As consultas rodam com `Promise.allSettled`. Se uma fonte falhar, as demais ainda podem gerar alertas. O código de saída 1 sinaliza a falha. Nas consultas, cada tentativa tem limite de 15 segundos, com até duas novas tentativas para erros de rede, HTTP 429 ou 5xx.
- O histórico usa a chave `fonte:id` e a última data de aparição em UTC. Chaves auxiliares com SHA-256 identificam links sem parâmetros de rastreamento e anúncios de descrição longa idêntica, mesma empresa, cargo, cidade e modalidade. Vagas com endereços e horários distintos podem ser ofertas separadas. Uma vaga nova só entra após confirmação do Telegram. A gravação usa arquivo temporário e renomeação. Um histórico inválido interrompe a execução para preservar os dados. Registros ausentes por 90 dias expiram.
- Cada processo aguarda pelo menos 1,1 segundo entre respostas consecutivas e respeita o tempo indicado pelo Telegram em caso de limite de requisições.

## Limitações

- A Gupy usa um endpoint não documentado, sujeito a mudanças. A busca consulta até duas páginas por termo. O GitHub fornece até 100 issues abertas por rodada.
- A mesma vaga com links e textos diferentes ainda pode aparecer duas vezes. Os resumos usam trechos do anúncio e podem omitir informações. Os filtros de experiência e exclusividade dependem do texto disponível e podem errar quando o anúncio é ambíguo ou omite requisitos. Confira o anúncio antes de se candidatar.
- Cada cópia do repositório usa seu próprio histórico. Rodar envios locais e agendados com históricos diferentes pode repetir alertas.
- O [agendamento do GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) usa a branch padrão e pode atrasar. Em repositórios públicos, o GitHub desativa os agendamentos após 60 dias sem atividade no repositório.

## Próximos passos

Confira a prévia com `npm run dry-run` ao ajustar os filtros e teste os três comandos no chat configurado. Depois da primeira execução do workflow, compare os totais com os alertas recebidos e confira a atualização do histórico.
