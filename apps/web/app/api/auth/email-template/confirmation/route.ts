const CONFIRMATION_TEMPLATE = `<!doctype html>
<html lang="vi">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Xác minh email đăng ký 1GIAOVIEN</title>
  </head>
  <body style="margin:0;background:#f4f7ff;color:#18213d;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f7ff;padding:32px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border:1px solid #e4e9f5;border-radius:20px;overflow:hidden;">
            <tr>
              <td style="background:#ffffff;border-bottom:1px solid #edf0f7;padding:28px 32px;text-align:center;">
                <img src="https://1giaovien.example/logo-1giaovien.png" alt="1GIAOVIEN" width="220" style="display:inline-block;max-width:100%;height:auto;background:#ffffff;">
              </td>
            </tr>
            <tr>
              <td style="padding:36px 36px 12px;">
                <p style="margin:0 0 10px;color:#155eef;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;">Chào mừng thầy cô</p>
                <h1 style="margin:0;color:#18213d;font-size:28px;line-height:1.25;">Xác minh email của bạn</h1>
                <p style="margin:20px 0 0;color:#52607a;font-size:16px;line-height:1.65;">Cảm ơn thầy cô đã đăng ký tài khoản 1GIAOVIEN. Hãy xác minh địa chỉ email để bắt đầu soạn giáo án, slide và phiếu học tập.</p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 36px 12px;text-align:center;">
                <a href="{{ .ConfirmationURL }}" style="display:inline-block;background:#155eef;border-radius:10px;color:#ffffff;font-size:16px;font-weight:700;line-height:48px;padding:0 28px;text-decoration:none;">Xác minh email</a>
              </td>
            </tr>
            <tr>
              <td style="padding:12px 36px 32px;">
                <p style="margin:0;color:#68758e;font-size:13px;line-height:1.7;">Nếu nút không hoạt động, thầy cô có thể sao chép đường dẫn xác minh trong email và mở bằng trình duyệt.</p>
                <p style="margin:20px 0 0;color:#9aa4b8;font-size:12px;line-height:1.6;">Liên kết chỉ dùng một lần. Nếu thầy cô không thực hiện đăng ký, có thể bỏ qua email này.</p>
              </td>
            </tr>
            <tr>
              <td style="border-top:1px solid #edf0f7;padding:20px 36px;text-align:center;">
                <p style="margin:0;color:#9aa4b8;font-size:12px;line-height:1.6;">© 1GIAOVIEN · Nền tảng hỗ trợ công việc dạy học</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

export function GET(): Response {
  return new Response(CONFIRMATION_TEMPLATE, {
    status: 200,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/html; charset=utf-8",
    },
  });
}
