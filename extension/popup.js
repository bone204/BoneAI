const syncBtn = document.getElementById('syncBtn');
const statusEl = document.getElementById('status');
const backendUrlInput = document.getElementById('backendUrl');

function setStatus(ok, text) {
  statusEl.className = `status ${ok ? 'ok' : 'err'}`;
  statusEl.textContent = text;
}

/**
 * Runs inside the logged-in https://simap.mmlabs.online/ tab using its
 * same-origin DaSSO session cookie (HttpOnly cookie never leaves Chrome).
 */
async function fetchSimapTokenInPage() {
  const headers = { 'x-mm-app': 'simap' };

  const accRes = await fetch('https://api.mmlabs.online/api/v1/auth/accounts', {
    method: 'GET',
    credentials: 'include',
    headers,
  });
  if (!accRes.ok) {
    throw new Error(
      `Không lấy được tài khoản DaSSO (HTTP ${accRes.status}). Hãy đảm bảo bạn đã đăng nhập Simap.`,
    );
  }
  const accData = await accRes.json();
  const account = accData?.items?.[0];
  if (!account?.account_id) {
    throw new Error('Không tìm thấy tài khoản nào đang đăng nhập trên Simap.');
  }

  const accountId = account.account_id;

  const orgRes = await fetch(
    `https://api.mmlabs.online/api/v1/auth/orgs?account_id=${encodeURIComponent(accountId)}`,
    {
      method: 'GET',
      credentials: 'include',
      headers,
    },
  );
  let orgId = '';
  if (orgRes.ok) {
    const orgData = await orgRes.json();
    const activeOrg =
      orgData?.items?.find((o) => o.status === 'active') || orgData?.items?.[0];
    orgId = activeOrg?.id || '';
  }

  const tokenBody = {
    audience: 'simap',
    account_id: accountId,
    ...(orgId ? { org_id: orgId } : {}),
  };

  const tokRes = await fetch('https://api.mmlabs.online/api/v1/auth/token', {
    method: 'POST',
    credentials: 'include',
    headers: {
      ...headers,
      'content-type': 'application/json',
    },
    body: JSON.stringify(tokenBody),
  });
  const tokData = await tokRes.json().catch(() => ({}));
  if (!tokRes.ok || !tokData?.access_token) {
    throw new Error(
      tokData?.message ||
        tokData?.error ||
        `Không xin được Bearer token (HTTP ${tokRes.status}).`,
    );
  }

  return {
    accessToken: tokData.access_token,
    accountId,
    orgId,
    email: account.email || '',
  };
}

syncBtn.addEventListener('click', async () => {
  const backendUrl = backendUrlInput.value.trim().replace(/\/+$/, '');
  if (!backendUrl) {
    setStatus(false, 'Vui lòng nhập BoneAI Backend URL.');
    return;
  }

  syncBtn.disabled = true;
  syncBtn.textContent = 'Đang đồng bộ...';
  statusEl.className = 'status';

  try {
    const tabs = await chrome.tabs.query({
      url: ['https://simap.mmlabs.online/*'],
    });
    if (!tabs.length || !tabs[0].id) {
      throw new Error(
        'Chưa thấy tab https://simap.mmlabs.online/ đang mở. Hãy mở & đăng nhập Simap trước nhé!',
      );
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tabs[0].id },
      func: fetchSimapTokenInPage,
    });

    if (!result?.accessToken) {
      throw new Error('Không nhận được token từ tab Simap.');
    }

    const saveRes = await fetch(`${backendUrl}/api/bot/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        simapAccessToken: result.accessToken,
        simapAccountId: result.accountId,
        ...(result.orgId ? { simapOrgId: result.orgId } : {}),
      }),
    });
    if (!saveRes.ok) {
      throw new Error(`Không gửi được sang BoneAI (HTTP ${saveRes.status}).`);
    }

    const testRes = await fetch(`${backendUrl}/api/bot/simap/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });
    const testData = await testRes.json().catch(() => ({}));

    if (!testRes.ok || !testData?.ok) {
      throw new Error(testData?.error || 'Lưu token xong nhưng test Simap thất bại.');
    }

    const name =
      testData?.me?.member?.displayName || result.email || 'Simap User';
    const roomCount = Array.isArray(testData?.rooms) ? testData.rooms.length : 0;
    setStatus(
      true,
      `Thành công! Đã kết nối "${name}" (${roomCount} phòng). Quay lại http://localhost:3000 để chat ngay!`,
    );
  } catch (err) {
    setStatus(false, err instanceof Error ? err.message : String(err));
  } finally {
    syncBtn.disabled = false;
    syncBtn.textContent = 'Đồng bộ Simap → BoneAI';
  }
});
