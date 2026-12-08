# Assinatura do app Android

Passo a passo para criar a chave que assina o APK do TrackPort, guardá-la com segurança e entregá-la ao
GitHub Actions. Quem faz isto é a pessoa dona do repositório. Nenhuma senha vai para o chat, para o
repositório ou para o histórico do terminal.

## Por que isto importa

- O Android só instala uma versão nova **por cima** da instalada se as duas foram assinadas com a mesma
  chave. Todas as versões do TrackPort precisam ser assinadas com a chave que você vai criar aqui.
- **Se a chave se perder, as próximas versões não poderão atualizar o app instalado.** Quem usa o app
  terá de desinstalar e instalar de novo, e perde as configurações, que ficam
  dentro do app.
- Quem tiver a chave e a senha consegue publicar "atualizações" que o Android aceita como se fossem
  suas. Trate o arquivo e a senha como a senha de um banco.
- A chave nunca entra no repositório. Também não vai por e-mail nem por mensagem.

## O que você vai criar

| O quê | Para que serve |
|---|---|
| `trackport-release.p12` | O arquivo da chave. Fica só com você (passos 1 e 2). |
| Uma senha | Abre o arquivo. Vai no gerenciador de senhas. |
| Quatro segredos no environment `assinatura` do GitHub | Deixam o workflow assinar sem você (passo 3). |
| `packaging/android/certificado-sha256.txt` | A impressão digital do certificado, pública. O workflow só assina se a chave bater com ela (passo 4). |

Os segredos têm estes nomes, exatamente:

- `ANDROID_KEYSTORE_B64`: o arquivo da chave, convertido em texto (base64);
- `ANDROID_KEYSTORE_PASSWORD`: a senha do arquivo;
- `ANDROID_KEY_ALIAS`: o apelido da chave (`trackport`);
- `ANDROID_KEY_PASSWORD`: a senha da chave. No formato usado aqui (PKCS12) é a mesma do arquivo.

## 1. Criar a chave (uma vez só)

Precisa do `keytool`, que vem com o JDK. Se o comando abaixo não for achado, use o caminho completo:
`& "$env:JAVA_HOME\bin\keytool.exe"`.

```powershell
$pasta = Join-Path $HOME "chaves-trackport"
New-Item -ItemType Directory -Force $pasta | Out-Null
keytool -genkeypair -v -keystore "$pasta\trackport-release.p12" -storetype PKCS12 -alias trackport -keyalg RSA -keysize 4096 -validity 10000 -dname "CN=TrackPort"
```

- O `keytool` pede a senha na hora, digitada sem aparecer na tela. Assim ela não fica no histórico. Use
  uma senha longa, criada pelo gerenciador de senhas, e guarde lá antes de continuar. Se ele perguntar
  a senha da chave, aperte Enter para usar a mesma.
- A pasta fica fora do projeto, para nada disso entrar num commit.
- O certificado da chave é **público**: qualquer pessoa o vê dentro do APK. Por isso o nome é só
  `CN=TrackPort`; não ponha nome, e-mail nem cidade.
- `-validity 10000` são uns 27 anos.

## 2. Guardar e fazer cópia

1. Senha no gerenciador de senhas, junto com o apelido `trackport`.
2. O arquivo `trackport-release.p12` em **pelo menos dois lugares fora do computador e fora do GitHub**
   (por exemplo, um pen drive guardado em casa e o espaço seguro do gerenciador de senhas, se ele
   aceitar anexos). Nunca em e-mail, chat ou pasta pública.
3. Confira cada cópia. O comando pede a senha e mostra a impressão digital (SHA-256) do certificado,
   que precisa ser igual em todas as cópias:

   ```powershell
   keytool -list -v -keystore "$pasta\trackport-release.p12" -alias trackport
   ```

4. Anote a linha `SHA256:` do resultado. Ela não é secreta e serve nos passos 4 e 5.

## 3. Cadastrar os segredos no GitHub

Os segredos ficam no environment **`assinatura`** do repositório, nunca como segredos do repositório.
O environment já existe e só libera os segredos para tags `v*`: quem roda o workflow numa branch, ou
uma dependência comprometida no build, não chega à chave. A assinatura roda num job à parte, num runner
limpo, sem npm, pip nem Gradle.

### Pelo GitHub CLI (recomendado)

Precisa estar logado (`gh auth login`). Os comandos pedem o valor no terminal, sem mostrar, e não o
deixam no histórico.

```powershell
$arquivo = "$HOME\chaves-trackport\trackport-release.p12"
[Convert]::ToBase64String([IO.File]::ReadAllBytes($arquivo)) | gh secret set ANDROID_KEYSTORE_B64 --env assinatura --repo 1Kibe/trackport
```

```powershell
gh secret set ANDROID_KEYSTORE_PASSWORD --env assinatura --repo 1Kibe/trackport
```

```powershell
gh secret set ANDROID_KEY_PASSWORD --env assinatura --repo 1Kibe/trackport
```

```powershell
gh secret set ANDROID_KEY_ALIAS --body trackport --env assinatura --repo 1Kibe/trackport
```

Nos dois comandos de senha, digite ou cole a senha quando ele pedir (é a mesma nos dois).

### Pelo site

Repositório > Settings > Environments > `assinatura` > Environment secrets > Add environment secret, um
segredo por vez. Para o `ANDROID_KEYSTORE_B64`, copie o texto sem mostrá-lo:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\chaves-trackport\trackport-release.p12")) | Set-Clipboard
```

Cole no GitHub e limpe a área de transferência em seguida (`Set-Clipboard -Value " "`). Se o Windows
guarda o histórico da área de transferência (Win + V), apague a entrada de lá também.

### Conferir

```powershell
gh secret list --env assinatura --repo 1Kibe/trackport
```

Mostra só os nomes, nunca os valores. Têm de aparecer os quatro. Em Settings > Environments >
`assinatura`, a regra de implantação tem de continuar "Selected branches and tags" com só a tag `v*`.

## 4. Fixar o certificado no repositório

Grave a impressão digital da linha `SHA256:` anotada no passo 2 em
`packaging/android/certificado-sha256.txt`: só os pares de letras e números, sem o rótulo `SHA256:` (pode
colar como o `keytool` mostra, com os `:`). Leve o arquivo para a `main` por um PR. Antes de anexar o APK à
release, o workflow confere que a chave dos segredos é esta: se alguém trocar o segredo, por engano ou
não, a release falha em vez de sair com outra chave. Sem o arquivo, a release também falha.

## 5. Conferir o certificado do APK

Depois de publicar a primeira versão, baixe o `.apk` e o `.sha256` da release e confira.

O certificado (compare com a linha `SHA256:` anotada no passo 2; o `apksigner` escreve em minúsculas e
sem os `:`):

```powershell
$ferramentas = Get-ChildItem "$env:LOCALAPPDATA\Android\Sdk\build-tools" | Sort-Object Name | Select-Object -Last 1
& "$($ferramentas.FullName)\apksigner.bat" verify --print-certs .\TrackPort-0.1.0-android.apk
```

Procure `Signer #1 certificate SHA-256 digest`. Tem de ser igual ao da sua chave, e o nome do
certificado tem de ser `CN=TrackPort`. Se aparecer `Android Debug`, o APK está com a chave de testes
e não pode ser publicado. Se o caminho do SDK for outro no seu computador, ajuste a primeira linha.

O arquivo (o resultado dos dois comandos tem de ser o mesmo valor):

```powershell
(Get-FileHash .\TrackPort-0.1.0-android.apk -Algorithm SHA256).Hash.ToLower()
(Get-Content .\TrackPort-0.1.0-android.apk.sha256).Split(" ")[0]
```

## 6. Publicar uma versão

1. Suba a versão em `pyproject.toml` (formato `MAJOR.MINOR.PATCH`, com `MINOR` e `PATCH` de 0 a 99).
2. Envie a tag `v` + a versão (por exemplo `git tag v0.2.0` e `git push origin v0.2.0`). O workflow
   "App do Windows" monta o instalador, cria a release e chama o "App do Android" na mesma tag.
3. O workflow "App do Android" monta o APK sem assinatura, assina num job à parte (com os segredos do
   environment `assinatura` e conferindo o certificado do passo 4) e anexa o APK e o `.sha256` à release.
   Uma release publicada à mão no GitHub também chama ele.

Se faltar algum dos quatro segredos ou o certificado não bater, o workflow falha **antes** de publicar
qualquer coisa: uma release nunca recebe um APK sem assinatura. Rodando o workflow à mão
(`workflow_dispatch`) numa branch, ou num PR que mexe no app, o APK sai só como artefato, sem
assinatura e com `sem-assinatura` no nome; à mão numa tag `v*` ele publica, como na release.

## Se algo der errado

- **Perdi o arquivo ou a senha e não tenho cópia.** Não tem como recuperar. Crie uma chave nova (passos
  1 a 4, trocando os segredos e o `certificado-sha256.txt`). As pessoas que já têm o app precisam desinstalar e instalar de novo;
  antes disso, copiem as músicas, que as configurações se perdem.
- **Achei que a chave ou a senha vazou.** Trate como perdida: crie uma chave nova, troque os segredos
  e o `certificado-sha256.txt` e apague os antigos (`gh secret delete NOME --env assinatura --repo 1Kibe/trackport`).
- **Quero trocar a senha.** `keytool -storepasswd -keystore "$pasta\trackport-release.p12"` e depois
  atualize `ANDROID_KEYSTORE_PASSWORD` e `ANDROID_KEY_PASSWORD` (passo 3). Faça uma cópia nova do
  arquivo depois.
