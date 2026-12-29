import { expect, test } from '@playwright/test';

const GLB_PATH = 'dev-only-assets/3d/orbit-test-car.glb';

test.describe('3D Asset Lab — Fase 2', () => {
  test.use({ acceptDownloads: true });

  test('abertura direta da página 3d-asset-lab.html', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await expect(page.locator('h1')).toContainText('3D Asset Lab');
    await expect(page.locator('#file-input')).toBeVisible();
    await expect(page.locator('#btn-save')).toBeDisabled();

    const critical = errors.filter((e) => !e.includes('404') && !e.includes('favicon'));
    expect(critical.length).toBe(0);
  });

  test('seleção de GLB válido e validação', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    // Seleciona o arquivo GLB local
    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);

    // Validação deve apresentar resultado positivo
    const valResult = page.locator('#val-result');
    await expect(valResult).not.toContainText('Nenhum arquivo selecionado');

    // Pré-visualização deve aparecer (canvas substitui "Sem modelo")
    const previewEmpty = page.locator('#preview-empty');
    await expect(previewEmpty).toBeHidden();
    await expect(page.locator('#preview-box canvas')).toBeVisible();

    // Resumo do modelo deve ser exibido
    await expect(page.locator('#model-summary')).toContainText('Triângulos');

    // Botão salvar deve estar habilitado (salva é explícita, não automática)
    await expect(page.locator('#btn-save')).toBeEnabled();

    // Nenhuma mensagem de erro de validação
    await expect(page.locator('#msg-error')).toBeHidden();
  });

  test('rejeição de arquivo inválido', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    // Envia um arquivo de texto como se fosse GLB
    await page.setInputFiles('#file-input', {
      name: 'not-a-model.glb',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('esto nao e um glb valido'),
    });
    await page.waitForTimeout(1500);

    await expect(page.locator('#msg-error')).toBeVisible();
    await expect(page.locator('#btn-save')).toBeDisabled();
    await expect(page.locator('#preview-empty')).toBeVisible();
  });

  test('pré-visualização antes de salvar (não salva automaticamente)', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);

    // Modelo pré-visualizado mas ainda não salvo
    await expect(page.locator('#preview-box canvas')).toBeVisible();

    // Recarregar a página: o arquivo não deve estar salvo (não foi clicado em Salvar)
    await page.reload();
    await page.waitForTimeout(2000);

    // Após recarregar sem salvar, o botão salvar deve estar desabilitado (sem arquivo selecionado)
    await expect(page.locator('#btn-save')).toBeDisabled();
  });

  test('salvamento explícito do ativo', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);

    await expect(page.locator('#btn-save')).toBeEnabled();
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);

    // Mensagem de sucesso
    await expect(page.locator('#msg-success')).toBeVisible();

    // O ativo deve aparecer na lista
    await expect(page.locator('#asset-list .item')).toHaveCount(1);
    await expect(page.locator('#asset-list .item .name')).toContainText('orbit-test-car.glb');
  });

  test('persistência após recarregar a página', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);

    await expect(page.locator('#asset-list .item .name')).toContainText('orbit-test-car.glb');

    // Recarregar: o ativo deve continuar na lista
    await page.reload();
    await page.waitForTimeout(2000);

    await expect(page.locator('#asset-list .item .name')).toContainText('orbit-test-car.glb');
  });

  test('listagem de ativos salvos sem carregar binário', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);

    const items = page.locator('#asset-list .item');
    await expect(items).toHaveCount(1);

    // Cada item exibe metadados (nome, tamanho, SHA-256, data)
    const first = items.first();
    await expect(first.locator('.name')).toBeVisible();
    await expect(first.locator('.meta')).toContainText('bytes');
    await expect(first.locator('.meta')).toContainText('SHA-256');

    // Botões de ação por item
    await expect(first.locator('.btn-preview')).toBeVisible();
    await expect(first.locator('.btn-delete')).toBeVisible();
  });

  test('carregamento de ativo salvo (pré-visualizar existente)', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);

    // Limpar pré-visualização atual
    await page.locator('#btn-clear').click();
    await page.waitForTimeout(500);
    await expect(page.locator('#preview-empty')).toBeVisible();

    // Pré-visualizar o ativo salvo
    await page.locator('.btn-preview').first().click();
    await page.waitForTimeout(1500);

    await expect(page.locator('#preview-box canvas')).toBeVisible();
    await expect(page.locator('#preview-empty')).toBeHidden();
    await expect(page.locator('#msg-info')).toBeVisible();
  });

  test('detecção de duplicado (mesmo SHA-256 não cria novo registro binário)', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    // Primeira importação
    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);
    await expect(page.locator('#asset-list .item')).toHaveCount(1);

    // Segunda importação do mesmo arquivo: deve ser detectado como duplicado
    await page.locator('#btn-clear').click();
    await page.waitForTimeout(500);
    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);

    // Ainda deve haver apenas 1 item na lista (não duplicou o binário)
    await expect(page.locator('#asset-list .item')).toHaveCount(1);
    // Mensagem informando que já existe
    await expect(page.locator('#msg-info')).toContainText('já está armazenado');
  });

  test('exclusão de ativo salvo', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);
    await expect(page.locator('#asset-list .item')).toHaveCount(1);

    // Excluir o ativo (confirma o diálogo)
    page.on('dialog', (dialog) => dialog.accept());
    await page.locator('.btn-delete').first().click();
    await page.waitForTimeout(1000);

    await expect(page.locator('#msg-success')).toBeVisible();
    // O ativo específico deve ter sumido da lista
    await expect(page.locator('#asset-list .item .name')).toHaveCount(0);
    // E o estado vazio é apresentado
    await expect(page.locator('#asset-list')).toContainText('Nenhum ativo salvo');
  });

  test('consistência de metadados e binário (metadados + binário recuperáveis)', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);

    const item = page.locator('#asset-list .item').first();
    const filename = await item.locator('.name').textContent();

    // Pré-visualizar o ativo salvo (recupera binário e metadados)
    await item.locator('.btn-preview').click();
    await page.waitForTimeout(1500);

    await expect(page.locator('#preview-box canvas')).toBeVisible();
    await expect(page.locator('#model-summary')).toContainText('Triângulos');
    await expect(filename).toContain('orbit-test-car.glb');
  });

  test('nenhuma requisição de modelo externo', async ({ page }) => {
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://localhost') && !url.startsWith('https://localhost')) {
        externalRequests.push(url);
      }
    });

    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(2000);

    // Não deve haver requisições para modelos externos (apenas localhost)
    const modelRequests = externalRequests.filter((u) =>
      u.includes('.glb') || u.includes('.gltf') || u.includes('models') || u.includes('assets'),
    );
    expect(modelRequests.length).toBe(0);
  });

  test('informações de armazenamento', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.locator('#btn-storage').click();
    await page.waitForTimeout(1000);

    // Deve exibir alguma informação de armazenamento (sem erro)
    await expect(page.locator('#storage-info')).toBeVisible();
  });

  test('descarte adequado de recursos ao encerrar', async ({ page }) => {
    await page.goto('/3d-asset-lab.html');
    await page.waitForTimeout(2000);

    await page.setInputFiles('#file-input', GLB_PATH);
    await page.waitForTimeout(1500);
    await page.locator('#btn-save').click();
    await page.waitForTimeout(1500);

    // Limpar pré-visualização libera recursos
    await page.locator('#btn-clear').click();
    await page.waitForTimeout(500);

    await expect(page.locator('#preview-empty')).toBeVisible();
    await expect(page.locator('#btn-save')).toBeDisabled();
  });
});
