# Política de privacidade

Esta política explica quais dados este servidor Kumbu² guarda sobre você, para quê e por quanto tempo. O Kumbu² é software livre; este servidor é mantido pelo operador indicado nas informações legais, que é o controlador dos seus dados nos termos do Regulamento Geral sobre a Proteção de Dados (RGPD/GDPR).

<!-- if:contact -->
Para dúvidas e solicitações sobre os seus dados, escreva para {{contact}}.
<!-- end -->
<!-- if:nocontact -->
Para dúvidas e solicitações sobre os seus dados, entre em contato com o operador indicado nas informações legais.
<!-- end -->

## O que guardamos e por quê

**Sua conta.** Seu nome de usuário, seu nome de exibição, sua função, a data de criação da conta e a do seu último acesso. A sua senha em si nunca é guardada, apenas o necessário para verificá-la. Esses dados são necessários para prestar o serviço que você usa (art. 6(1)(b) do GDPR).

**Suas notas e arquivos.** Eles são guardados criptografados, com chaves que só podem ser abertas pela sua senha, pelas suas sessões e pelas chaves e conexões que você cria. O conteúdo, os nomes e os caminhos não podem ser lidos no banco de dados, nem mesmo pelo operador. Quem compartilha um cofre com quem, e desde quando, fica guardado sem criptografia, para que o compartilhamento funcione.

**Unidades.** Se você adicionar uma unidade, este servidor busca os arquivos dela no seu servidor WebDAV, como um Nextcloud, com o acesso que você salvou, e guarda apenas um índice criptografado deles. Se você também permitir alterações, ele guarda uma cópia criptografada do que altera ou exclui lá, por 30 dias ou, se você escolher, até 90; você pode excluir essas cópias imediatamente. Um registro dessas alterações (quando, qual arquivo, por quem) é mantido até você excluir sua conta. Só você pode ler as cópias e o registro, não o operador.

**Suas sessões.** Ao entrar, é definido um único cookie, `__Host-kumbu_session`. Ele contém um segredo aleatório e é estritamente necessário para o login. Uma sessão termina após 30 minutos sem uso e, no máximo, após 12 horas; se você escolher continuar conectado, após 7 dias sem uso e, no máximo, após 30 dias. Para cada sessão, o servidor guarda quando ela foi usada pela última vez e o tipo de navegador e sistema ("Firefox on Linux"), deduzido do que o seu navegador envia, sem guardar mais do que isso, para que você possa ver e encerrar as suas sessões nas Configurações.

<!-- if:publish -->
**Notas publicadas.** Ao abrir o link de uma nota ou skill publicada, é definido um cookie, `kumbu_reader` ou `kumbu_skill`, que contém apenas o código do link e só é enviado para essa página.
<!-- end -->

**Atividade.** Para cada cofre, o servidor conta quantos arquivos os seus membros e os agentes deles gravaram por hora, durante {{activityDays}} dias. As contagens são criptografadas com a chave do cofre: só quem tem acesso ao cofre pode lê-las.

**Endereços IP.** O Kumbu² não mantém registro de acessos e não grava nenhum endereço IP em disco. Ele mantém o seu endereço na memória por alguns minutos para limitar tentativas de login malsucedidas e semelhantes, o que protege as contas contra adivinhação de senhas (art. 6(1)(f) do GDPR).

<!-- if:accessrequests -->
**Pedidos de acesso.** Se você pedir acesso pelo formulário da página de login, o servidor guarda o seu nome, o seu endereço de e-mail e a sua mensagem, para que um administrador possa decidir se vai convidar você (art. 6(1)(b) do GDPR). Só administradores podem lê-los. Um pedido respondido é excluído na hora; um pedido sem resposta, após {{accessRequestDays}} dias. Se você for convidado, o seu nome vira a observação do convite, e o administrador escreve para você do próprio e-mail.
<!-- end -->

**No seu dispositivo.** O app guarda as suas preferências (idioma, tema, tamanho do texto, largura dos painéis, como você ordenou uma tabela ou recolheu um bloco) no armazenamento do navegador, e os próprios arquivos no cache do navegador, para iniciar rapidamente. Se você ativar o modo offline (Configurações, Este dispositivo), uma cópia criptografada dos cofres que você escolher fica no seu navegador.
<!-- if:python -->
Blocos Python rodam apenas no seu navegador: o código e os dados deles não vão para o servidor nem para nenhum outro lugar.
<!-- end -->

<!-- if:novoice -->
**Sem rastreamento.** O Kumbu² usa apenas os cookies acima, que são estritamente necessários. Não há análise de uso, publicidade nem rastreamento, e nada é carregado de outros servidores, nem fontes, nem scripts, nem imagens: o navegador só pode se conectar a este servidor. Por isso não é pedido nenhum consentimento para cookies.
<!-- end -->
<!-- if:voice -->
**Sem rastreamento.** O Kumbu² usa apenas os cookies acima, que são estritamente necessários. Não há análise de uso, publicidade nem rastreamento, e nada é carregado de outros servidores, nem fontes, nem scripts, nem imagens: o navegador se conecta apenas a este servidor e, enquanto você dita ou ouve a leitura de uma nota, à ElevenLabs (veja abaixo). Por isso não é pedido nenhum consentimento para cookies.
<!-- end -->

## Quando os dados saem deste servidor

Somente quando você ou o operador decidirem:

- **Seus agentes e apps.** Um assistente de IA ou outro app que você conecta com uma chave ou uma conexão lê e grava o que você permitir. O que ele faz com esses dados depende do respectivo fornecedor, que você escolheu.
- **Compartilhamento.** Um cofre que você compartilha pode ser lido por quem você compartilhou; uma nota que você publica, por qualquer pessoa que tenha o link.
<!-- if:curl -->
- **Buscas na web.** Se você permitir que um agente busque conteúdo na web, este servidor solicita aos sites que você cadastrou o que o agente indicar, com as chaves que você salvou. Os sites veem a solicitação vindo deste servidor. Um registro das buscas (quem, quando, qual site, quanto) é mantido por 90 dias.
<!-- end -->
<!-- if:embeddings -->
- **Pesquisa semântica com um fornecedor externo.** Por padrão, a pesquisa roda neste servidor. Se o dono de um cofre, ou o operador, escolheu um fornecedor externo para um cofre, o texto das notas e as consultas de pesquisa desse cofre são enviados a esse fornecedor.
<!-- end -->
<!-- if:aiactions -->
- **Ações de IA.** Quando você executa uma ação de IA, aquilo com que ela trabalha vai deste servidor para o fornecedor do modelo que a executa: o texto de uma nota ou a parte selecionada, as notas vinculadas que você adicionou, o glossário do cofre e o seu, uma imagem ou as páginas de um PDF. Nada sai antes de você iniciar uma. O que o fornecedor faz com isso está na política de privacidade dele. O rascunho das notas feitas a partir de um PDF é armazenado criptografado, de modo que só você pode abri-lo, até você salvá-lo ou excluí-lo, e por no máximo 30 dias após a última etapa da leitura.
<!-- end -->
<!-- if:voice -->
- **Ditado e leitura em voz alta.** Enquanto você dita, o som do seu microfone vai do navegador diretamente para a ElevenLabs (ElevenLabs Inc.), que o transforma em texto; enquanto você ouve a leitura de uma nota, o texto dela vai para lá e volta como fala. O endereço IP do seu navegador vai junto. Nada é enviado quando você não está fazendo nenhuma das duas coisas, e nada disso passa por este servidor.
<!-- end -->
<!-- if:voiceus -->
  A ElevenLabs trata esses dados fora da UE, principalmente nos EUA.
<!-- end -->
<!-- if:voiceeu -->
  A ElevenLabs trata esses dados na UE.
<!-- end -->
<!-- if:voicein -->
  A ElevenLabs trata esses dados na Índia.
<!-- end -->
<!-- if:voicesg -->
  A ElevenLabs trata esses dados em Singapura.
<!-- end -->
<!-- if:voicezero -->
  O operador configurou a ElevenLabs para não guardar nada (modo de retenção zero).
<!-- end -->
<!-- if:voicelogged -->
  A ElevenLabs guarda esses dados conforme a própria política de privacidade.
<!-- end -->
<!-- if:marketplaces -->
- **Marketplaces de skills.** Quando você navega por eles, o servidor busca listas de skills no GitHub. Nada sobre você é enviado.
<!-- end -->

## Por quanto tempo

Os seus dados são mantidos enquanto a sua conta existir. Excluir a sua conta exclui junto os seus cofres, chaves, conexões e sessões; se você quiser, os membros de um cofre que você compartilha ficam com ele, somente para leitura, por mais 7 dias. Uma nota excluída fica na lixeira por 30 dias, cada nota mantém as suas últimas 10 versões, e os checkpoints ficam até você removê-los. Os backups do operador podem conter dados pelo tempo em que forem mantidos.

## Seus direitos

Você tem direito de acesso, retificação, eliminação, limitação do tratamento, portabilidade dos dados e oposição (arts. 15 a 21 do GDPR). Boa parte disso você mesmo pode fazer: exportar os seus cofres (Configurações, Conta, Dados), alterar ou excluir notas e excluir a sua conta. Para todo o resto, entre em contato com o operador. Você também tem o direito de apresentar uma reclamação a uma autoridade de controle de proteção de dados, em especial no Estado-Membro da UE onde você mora ou trabalha.
