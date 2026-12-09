import { createIconPicker } from '../../community-icon-picker.js';
import { getCategories, createCommunityRecord, uploadCommunityImage } from '../../api.js';
import {
  URLS, EMOJIS, requireUser, renderTabs, fillSelect, createRuleEditor, createCoverPicker, toast
} from '../../community-common.js';

/* 作成画面：1画面に収まるよう、選択式はプルダウン */

const $ = (id) => document.getElementById(id);

async function init() {
  renderTabs('find');
  const auth = await requireUser();
  if (!auth) return;

  const categories = await getCategories();
  fillSelect($('newCategory'), [['', 'カテゴリを選択…'], ...categories.map((c) => [c.name, c.name])], '');
  fillSelect($('newVisibility'), [
    ['public', '公開（誰でもすぐ参加できる）'],
    ['approval', '承認制（管理者が承認した人だけ参加）']
  ], 'public');
  fillSelect($('newIcon'), EMOJIS.map((emoji) => [emoji, emoji]), EMOJIS[0]);

  const rules = createRuleEditor(document.querySelector('[data-rules]'), []);
  const icon = createIconPicker($('newIcon'));
  const cover = createCoverPicker(document.querySelector('[data-cover]'));

  const validate = () => {
    const name = $('newName').value.trim();
    const desc = $('newDesc').value.trim();
    $('newNameError').textContent = name ? '' : 'コミュニティ名を入力してください。';
    $('newDescError').textContent = desc ? '' : '説明を入力してください。';
    if (!$('newCategory').value) toast('カテゴリを選択してください。', 'error');
    return Boolean(name && desc && $('newCategory').value);
  };

  $('createForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!validate()) return;
    const submit = $('createSubmit');
    submit.disabled = true;
    submit.textContent = '作成中…';
    try {
      const headerUrl = await cover.resolve((file) => uploadCommunityImage(auth.user.id, file));
      const iconUrl = await icon.resolve((file) => uploadCommunityImage(auth.user.id, file));
      const created = await createCommunityRecord({
        ownerId: auth.user.id,
        name: $('newName').value.trim(),
        description: $('newDesc').value.trim(),
        categoryName: $('newCategory').value,
        visibility: $('newVisibility').value,
        rules: rules.get(),
        iconEmoji: $('newIcon').value, iconUrl,
        headerUrl
      });
      window.location.href = URLS.room(created.id);
    } catch (error) {
      console.error(error);
      toast('作成できませんでした。再度お試しください。', 'error');
      submit.disabled = false;
      submit.textContent = '作成する';
    }
  });
}

init().catch((error) => { console.error(error); toast('読み込めませんでした。再度お試しください。', 'error'); });
