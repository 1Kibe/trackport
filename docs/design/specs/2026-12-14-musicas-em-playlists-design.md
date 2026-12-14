# Músicas em playlists, onde guardar e ignorar

Aprovado em 14/12/2026. Três melhorias num PR só, no computador e no Android, mais dois acertos no Tocando agora pedidos no caminho.

## O que muda para a pessoa

1. **Menu da música › Adicionar a uma playlist.** Abre a lista das playlists, com **Nova playlist** no topo. As que já têm a música aparecem como "já está". O aviso "Adicionada a X" tem **Desfazer**. Dentro da playlist, o menu mostra **Tirar desta playlist** só para as que a pessoa pôs à mão; o arquivo continua em Todas as músicas.
2. **Baixar uma música avulsa.** Só para link de uma música: a janela **Onde guardar?** oferece **Sem playlist** (já marcado; fica em Todas as músicas), **Nova playlist** e **Numa playlist**, que fica por último porque a lista se abre embaixo dela. Link de playlist ou álbum continua como antes. Playlists de uma música que já existem não mudam.
3. **Ignorar música**, na janela "Qual é o áudio certo?". Tira o aviso sem pedir confirmação, com **Desfazer**. Vale para a biblioteca inteira: baixar ou atualizar de novo não pergunta. Para voltar atrás: a página da playlist mostra "1 música ignorada" (**Ver**, **Escolher áudio**), a linha dela em Downloads também, e colar o link dessa música traz a pergunta de volta.

Pedidos durante o trabalho:

4. **Letra sem troca brusca.** No painel lateral e nos cartões do Tocando agora, cada linha é um elemento só (`LyricRoll`), que sobe de lugar e muda de tamanho e cor quando a música avança. Outra música ou um salto na barra troca o conjunto com um fade. A caixa tem sempre a mesma altura.
5. **Sem a dica do disco.** "Clique para virar o disco" deixa de aparecer ao passar o mouse; o clique continua virando.

## Caminhos considerados

- **Marcar a música posta à mão nos dados da playlist (escolhido).** Uma lista de nomes no `.trackport.json`. A atualização já lê e grava esse arquivo com a trava da playlist, e ele já vai para o lugar certo no Android.
- Guardar as músicas à mão num arquivo à parte: mais um arquivo para manter igual ao `.m3u8`, sem ganho.
- Nunca remover nada que não veio do link: não separa a música da pessoa da que saiu da origem, e o aviso "saiu da playlist" perderia o sentido.

## Como fica guardado

- `.trackport.json` ganha `mine`: os nomes (sem `.mp3`) das músicas postas à mão. Toda gravação dos dados o mantém. `library.compare` não conta essas músicas como "saiu", e a lista gravada ao fim de um download as mantém no lugar em que estavam (`.m3u8` inclusive, que no Android é a única ligação com a playlist).
- Playlist criada à mão: `source` vazio, sem `order`. Sem músicas depois de um **Desfazer**, a pasta some.
- "Tirar desta playlist" vale para `mine` que não está em `order` (a da origem voltaria na próxima atualização).
- `.trackport-review.json` ganha `ignored`: a pendência inteira (com as opções), movida de `items`. Uma versão antiga do app descarta essa parte e só volta a perguntar.
- Pendência de música que entra numa playlist à mão guarda a playlist em `by_hand`, para a música entrar em `mine` quando o áudio for escolhido.

## Download com destino

- `POST /api/jobs` aceita `loose: true`, `playlist: <pasta>` ou `new_playlist: <nome>`, só para link de uma música (`Collection.single`). Sem nenhum deles, tudo como antes.
- Solta: a pasta do job é "Todas as músicas" e nenhuma lista é gravada. Com playlist: a música baixa para "Todas as músicas" e entra pela mesma função do menu; a lista e os dados que já existem não são refeitos.

## Faixa ignorada

- Novo estado final de faixa, `ignored`. No começo do download, a faixa ignorada que ainda não está na biblioteca não é buscada. A conferência da playlist a devolve à parte, fora de novas e falhas.
- Pedir a música de propósito (link dela, **Escolher o áudio**) tira das ignoradas.

## Fora

- Mudar a ordem das músicas de uma playlist, renomear playlist e adicionar várias músicas de uma vez.
- O destino no uso pela linha de comando (`trackport <link>`), que continua como antes.
