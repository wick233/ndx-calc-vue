<template>
  <!-- 原生模态确认弹窗：清空恢复默认前二次确认，防误触丢失分段与参数 -->
  <dialog id="reset_dlg" class="confirm-dlg" closedby="any" aria-labelledby="reset_dlg_title">
    <h1 id="reset_dlg_title">确认清空并恢复默认？</h1>
    <p>这会清除你在本浏览器保存的所有参数、分段定投以及深浅色偏好，并刷新页面。</p>
    <form method="dialog" class="dlg-actions">
      <button class="btn" type="submit" value="cancel" autofocus>取消</button>
      <button class="btn btn-danger" type="submit" value="confirm">确认清空</button>
    </form>
  </dialog>
</template>
