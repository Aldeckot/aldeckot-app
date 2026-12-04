# Editor de imagens local

O editor é compartilhado por Inventário, Gestão TI, Controle TI, Flux e Suprimentos, inclusive equipamentos como balanças. O recorte manual funciona sem IA. O botão **Remover fundo com IA** inicia um Web Worker que carrega o modelo uma única vez na sessão; o navegador mantém os recursos estáticos em cache na publicação. A foto não é enviada a um serviço de IA.

## Recursos redistribuídos

- **U²-NetP**, `assets/models/u2netp.onnx`, 4.574.861 bytes, SHA-256 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`. Origem: [release do rembg](https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx). O MD5 `8e83ca70e441ab06c318d82300c84806` corresponde ao valor fixado no [carregador do rembg](https://github.com/danielgatis/rembg/blob/main/rembg/sessions/u2netp.py). O [projeto U²-Net](https://github.com/xuebinqin/U-2-Net) usa Apache-2.0; cópia em `docs/licenses/U-2-Net-LICENSE.txt`.
- **ONNX Runtime Web 1.31.1**, arquivos de distribuição em `assets/ort/`, obtidos do [pacote npm](https://www.npmjs.com/package/onnxruntime-web). Integridade do tarball: `sha512-5GeH+bWQ+HxM10z7erGlsWqryrwMbSvm/1tkIsKTT48g0fI19VXVVC435t4t7VsPdSQeS7NmuZPXrQ73k82URw==`. Licença MIT; cópia em `docs/licenses/onnxruntime-LICENSE.txt`. A distribuição local inclui apenas o JavaScript WASM, o carregador e o binário necessários, aproximadamente 14,9 MB.

O processamento usa WebAssembly para compatibilidade ampla. O modelo compacto reconhece saliência, não classes de produtos: cabos finos, objetos escuros sobre fundo escuro, reflexos e cenários complexos podem perder detalhes ou manter partes do fundo. A prévia antes/depois permite conferir o resultado, restaurar o original e usar apenas os ajustes manuais. Trocar por outro modelo exige comparação visual e nova revisão de tamanho, licença e desempenho.

## Persistência

Salvar no editor confirma apenas a imagem preparada. Nos formulários de Suprimentos, a gravação ainda depende do botão **Confirmar** do formulário. As fotografias oficiais usam os mesmos IDs e o bucket privado `supply-images`. Quando uma foto escolhida é tratada, o arquivo de origem é registrado primeiro, seguido do resultado; os caminhos anteriores permanecem no Storage e no histórico já existente para permitir recuperação. Arquivos idênticos continuam identificados por hash. O editor não altera vínculos, TAGs ou números de série.

Fotos antigas continuam sendo exibidas sem tratamento obrigatório. Para testá-lo, abra um equipamento editável, escolha uma foto e use **Remover fundo com IA**; confirme apenas depois de revisar o resultado. O carregamento inicial pode levar mais tempo porque transfere o modelo e o runtime ao navegador. Nenhuma migração de banco é necessária.
