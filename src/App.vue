<script setup lang="ts">
import { ref, computed, nextTick, watch, onBeforeUnmount } from 'vue'

type Role = 'user' | 'assistant'
type Status = 'streaming' | 'done' | 'stopped' | 'error'
interface Message { id: string; role: Role; content: string; status?: Status; createdAt?: number }
interface Conversation { id: string; title: string; createdAt: number; updatedAt: number; messages: Message[] }
const KEY = 'light-chat-conversations-v1'
const id = () => crypto.randomUUID()
function load(): Conversation[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '[]')
    if (!Array.isArray(saved)) return []
    return saved.filter((c): c is Conversation => c && typeof c.id === 'string' && Array.isArray(c.messages)).map(c => ({ ...c, messages: c.messages.map(m => m.status === 'streaming' ? { ...m, status: 'stopped' } : m) }))
  } catch { return [] }
}
const conversations = ref<Conversation[]>(load())
const currentId = ref<string | null>(null)
const draft = ref('')
const drafts = ref<Record<string, string>>({})
function rememberDraft() { if (currentId.value) drafts.value[currentId.value] = draft.value }
const controller = ref<AbortController | null>(null)
const streamingId = ref<string | null>(null)
const scrollArea = ref<HTMLElement | null>(null)
const composerInput = ref<HTMLTextAreaElement | null>(null)
const sidebarElement = ref<HTMLElement | null>(null)
const sidebarToggle = ref<HTMLButtonElement | null>(null)
const sidebarClose = ref<HTMLButtonElement | null>(null)
const nearBottom = ref(true)
const storageError = ref(false)
const copiedId = ref<string | null>(null)
const notice = ref('')
const editingId = ref<string | null>(null)
const editDraft = ref('')
const likedIds = ref<string[]>([])
const sidebarOpen = ref(false)
const isMobile = ref(window.matchMedia('(max-width: 700px)').matches)
const media = window.matchMedia('(max-width: 700px)')
const onMediaChange = (event: MediaQueryListEvent) => { isMobile.value = event.matches; if (!event.matches) sidebarOpen.value = false }
media.addEventListener('change', onMediaChange)
function closeSidebar() { sidebarOpen.value = false; if (isMobile.value) nextTick(() => sidebarToggle.value?.focus()) }
function openSidebar() { sidebarOpen.value = true; nextTick(() => sidebarClose.value?.focus()) }
function onEscape(event: KeyboardEvent) {
  if (!sidebarOpen.value || !isMobile.value) return
  if (event.key === 'Escape') { event.preventDefault(); closeSidebar(); return }
  if (event.key !== 'Tab' || !sidebarElement.value) return
  const items = Array.from(sidebarElement.value.querySelectorAll<HTMLElement>('button:not(:disabled)'))
  if (!items.length) return
  const first = items[0]!, last = items[items.length - 1]!
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
}
window.addEventListener('keydown', onEscape)
const current = computed(() => conversations.value.find(c => c.id === currentId.value))
const sorted = computed(() => [...conversations.value].sort((a, b) => b.updatedAt - a.updatedAt))
const isStreaming = computed(() => streamingId.value === currentId.value)
watch(conversations, value => {
  try { localStorage.setItem(KEY, JSON.stringify(value)); storageError.value = false } catch { storageError.value = true }
}, { deep: true })
function newChat() {
  rememberDraft()
  sidebarOpen.value = false
  const now = Date.now()
  const chat: Conversation = { id: id(), title: '新会话', createdAt: now, updatedAt: now, messages: [] }
  conversations.value.unshift(chat); currentId.value = chat.id; draft.value = ''; nearBottom.value = true
}
function openChat(chatId: string) { sidebarOpen.value = false; if (currentId.value === chatId) return; rememberDraft(); currentId.value = chatId; draft.value = drafts.value[chatId] || ''; nearBottom.value = true; scrollBottom() }
function back() { rememberDraft(); currentId.value = null; draft.value = '' }
function scrollBottom(force = true) { nextTick(() => { if (scrollArea.value && (force || nearBottom.value)) scrollArea.value.scrollTop = scrollArea.value.scrollHeight }) }
function onScroll() { const el = scrollArea.value; if (el) nearBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }
function formatDate(time: number) { if (!Number.isFinite(time)) return '时间未知'; return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(time) }
function onComposerKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing && event.keyCode !== 229) { event.preventDefault(); send() }
}
function resizeComposer(event: Event) { const el = event.target as HTMLTextAreaElement; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 150)}px` }
function send() {
  const text = draft.value.trim(), chat = current.value
  if (!text || !chat || controller.value || chat.messages.some(m => m.id === editingId.value)) return
  chat.messages.push({ id: id(), role: 'user', content: text, createdAt: Date.now() })
  if (chat.title === '新会话') chat.title = text.slice(0, 24) + (text.length > 24 ? '…' : '')
  chat.updatedAt = Date.now(); draft.value = ''; drafts.value[chat.id] = ''; if (composerInput.value) composerInput.value.style.height = 'auto'; nearBottom.value = true; scrollBottom()
  void generate(chat)
}
async function generate(chat: Conversation, position = chat.messages.length) {
  if (controller.value) return
  const assistant: Message = { id: id(), role: 'assistant', content: '', status: 'streaming', createdAt: Date.now() }
  chat.messages.splice(position, 0, assistant)
  // Use the reactive message so streamed changes are persisted and rendered.
  const message = chat.messages[position]!
  const abort = new AbortController(); controller.value = abort; streamingId.value = chat.id
  let done = false
  try {
    const messages = chat.messages.slice(0, position).filter(m => m.role === 'user' || (m.role === 'assistant' && m.content && m.status !== 'error')).map(({ role, content }) => ({ role, content }))
    const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')
    const response = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages }), signal: abort.signal })
    if (!response.ok) throw new Error(`服务返回错误（${response.status}）`)
    if (!response.body) throw new Error('没有收到响应数据')
    const reader = response.body.getReader(), decoder = new TextDecoder()
    let buffer = ''
    const consume = (event: string) => {
      const data = event.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
      if (!data) return
      if (data.trim() === '[DONE]') { done = true; return }
      const item: unknown = JSON.parse(data)
      if (typeof item === 'object' && item !== null && 'content' in item && typeof item.content === 'string') { message.content += item.content; if (currentId.value === chat.id) scrollBottom(false) }
    }
    while (true) {
      const result = await reader.read()
      buffer += decoder.decode(result.value, { stream: !result.done })
      const events = buffer.split(/\r?\n\r?\n/); buffer = events.pop() || ''
      events.forEach(consume)
      if (result.done) { if (buffer.trim()) consume(buffer); break }
    }
    if (!done) throw new Error('连接提前中断，请重试')
    message.status = 'done'
  } catch (error) {
    if (abort.signal.aborted) message.status = 'stopped'
    else { message.status = 'error'; console.error(error) }
  } finally {
    chat.updatedAt = Date.now(); controller.value = null; streamingId.value = null; if (currentId.value === chat.id) scrollBottom(false)
  }
}
function retry(message: Message) {
  const chat = current.value
  if (!chat || controller.value) return
  const index = chat.messages.findIndex(m => m.id === message.id)
  if (index < 0 || index !== chat.messages.length - 1) return
  chat.messages.splice(index, 1); nearBottom.value = true; void generate(chat, index)
}
function stop() { controller.value?.abort() }
function startEdit(message: Message) { if (editingId.value && editingId.value !== message.id) return; editingId.value = message.id; editDraft.value = message.content }
function cancelEdit() { editingId.value = null; editDraft.value = '' }
function saveEdit(message: Message) {
  const chat = current.value, text = editDraft.value.trim()
  if (!chat || !text || controller.value) return
  const index = chat.messages.findIndex(m => m.id === message.id)
  if (index < 0) return
  message.content = text
  chat.messages.splice(index + 1)
  if (index === 0) chat.title = text.slice(0, 24) + (text.length > 24 ? '…' : '')
  chat.updatedAt = Date.now()
  cancelEdit(); nearBottom.value = true; void generate(chat)
}
function toggleLike(messageId: string) {
  likedIds.value = likedIds.value.includes(messageId) ? likedIds.value.filter(id => id !== messageId) : [...likedIds.value, messageId]
}
function messageTime(time?: number) { return time ? new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(time) : '' }
async function copyMessage(message: Message) {
  try {
    await navigator.clipboard.writeText(message.content)
    copiedId.value = message.id
    notice.value = '已复制'; setTimeout(() => { if (notice.value === '已复制') notice.value = '' }, 1800)
    setTimeout(() => { if (copiedId.value === message.id) copiedId.value = null }, 1800)
  } catch { copiedId.value = null; notice.value = '复制失败，请手动选择文字复制。'; setTimeout(() => { notice.value = '' }, 3500) }
}
onBeforeUnmount(() => { controller.value?.abort(); media.removeEventListener('change', onMediaChange); window.removeEventListener('keydown', onEscape) })
</script>

<template>
  <div class="app-shell">
    <header class="topbar"><div class="brand"><span class="brand-mark">✳</span><span>轻聊</span><span class="brand-divider"></span><span class="brand-subtitle">AI 对话空间</span></div><span class="top-note"><span class="status-dot"></span> 本地演示</span></header>
    <button v-if="sidebarOpen" class="sidebar-overlay" aria-label="关闭会话侧栏" @click="closeSidebar"></button>
    <aside ref="sidebarElement" id="conversation-sidebar" class="sidebar" :class="{ open: sidebarOpen }" :inert="!sidebarOpen && isMobile" aria-label="会话侧栏">
      <div class="sidebar-top"><div class="sidebar-brand"><span class="brand-mark">✳</span><strong>轻聊</strong></div><button ref="sidebarClose" class="sidebar-close" aria-label="关闭会话侧栏" @click="closeSidebar">×</button></div>
      <button class="sidebar-new" @click="newChat">＋ <span>新建会话</span></button>
      <div class="sidebar-heading"><span>最近会话</span><span>{{ sorted.length }}</span></div>
      <div class="sidebar-list"><button v-for="chat in sorted" :key="chat.id" class="sidebar-item" :class="{ active: chat.id === currentId }" @click="openChat(chat.id)"><span class="sidebar-item-title">{{ chat.title }}</span><span class="sidebar-item-time">{{ formatDate(chat.updatedAt) }}</span></button><p v-if="!sorted.length" class="sidebar-empty">还没有会话，开始聊聊吧。</p></div>
      <div class="sidebar-footer"><span class="status-dot"></span>本地演示模式</div>
    </aside>
    <button ref="sidebarToggle" class="sidebar-toggle" aria-label="打开会话侧栏" aria-controls="conversation-sidebar" :aria-expanded="sidebarOpen" @click="openSidebar">☰</button>
    <main class="main">
      <div v-if="!current" class="list-page">
        <div class="page-heading"><div><div class="eyebrow">YOUR CONVERSATIONS</div><h1>会话列表</h1><p>记录每一次灵感与交流。</p></div><button class="primary new-button" @click="newChat"><span class="plus">＋</span> 新建会话</button></div>
        <div class="section-heading"><span>最近会话</span><span>{{ sorted.length }} 个会话</span></div>
        <div v-if="sorted.length" class="conversation-list">
          <button v-for="chat in sorted" :key="chat.id" class="conversation" @click="openChat(chat.id)"><span class="conversation-icon">✦</span><span class="conversation-copy"><strong>{{ chat.title }}</strong><span>{{ chat.messages.length ? (chat.messages[chat.messages.length - 1]?.content || '对话进行中') : '开启一段新的对话' }}</span></span><span class="conversation-meta"><span>{{ formatDate(chat.updatedAt) }}</span><span class="arrow">↗</span></span></button>
        </div>
        <div v-else class="empty"><div class="empty-icon">✳</div><h2>从一个想法开始</h2><p>这里还没有会话。新建一个，和 AI 聊聊吧。</p><button class="text-button" @click="newChat">创建第一个会话 <span>→</span></button></div>
      </div>
      <div v-else class="chat-page">
        <div class="chat-header"><button class="back" aria-label="返回会话列表" @click="back">←</button><div class="chat-title"><span>当前会话</span><h1>{{ current.title }}</h1></div><button class="subtle-button" aria-label="新建会话" @click="newChat">＋ <span>新建会话</span></button></div>
        <div ref="scrollArea" class="message-scroll" @scroll="onScroll"><div class="messages">
          <div v-if="!current.messages.length" class="chat-welcome"><div class="welcome-icon">✳</div><div class="eyebrow">A LITTLE SPACE FOR IDEAS</div><h2>你好，今天想聊些什么？</h2><p>提出问题、探索想法，或者随便聊聊。</p></div>
          <div v-for="message in current.messages" :key="message.id" class="message" :class="message.role"><div v-if="message.role === 'assistant'" class="avatar" aria-hidden="true">✳</div><div class="message-body"><div v-if="message.role === 'assistant'" class="message-label">轻聊 AI</div><div v-if="editingId === message.id" class="edit-box"><textarea v-model="editDraft" aria-label="编辑消息" rows="3"></textarea><p>保存后将重新生成回复，并移除这条消息之后的内容。</p><div class="edit-actions"><button @click="cancelEdit">取消</button><button class="edit-save" @click="saveEdit(message)" :disabled="!editDraft.trim() || !!controller">保存并重新生成</button></div></div><div v-else class="message-content">{{ message.content || (message.status === 'streaming' ? '正在思考…' : '') }}</div><div v-if="message.status === 'stopped'" class="message-status">已停止生成 <button v-if="current.messages[current.messages.length - 1]?.id === message.id" @click="retry(message)" :disabled="!!controller || !!editingId">重新生成</button></div><div v-if="message.status === 'error'" class="message-status error">回复失败，请检查连接后重试。 <button v-if="current.messages[current.messages.length - 1]?.id === message.id" @click="retry(message)" :disabled="!!controller">↻ 重新生成</button><span v-else>此消息后已有新对话，请发送新消息继续。</span></div><div v-if="editingId !== message.id" class="message-meta"><button v-if="message.content" class="copy-button icon-button" @click="copyMessage(message)" :aria-label="copiedId === message.id ? '已复制' : '复制消息'" :title="copiedId === message.id ? '已复制' : '复制'"><svg v-if="copiedId === message.id" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg><svg v-else viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button><button v-if="message.role === 'user'" class="copy-button icon-button" @click="startEdit(message)" :disabled="!!controller || (!!editingId && editingId !== message.id)" aria-label="编辑消息" title="编辑"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 20 4-.8L19 8.2a2.1 2.1 0 0 0-3-3L5 16.2 4 20Z"/><path d="m14.5 6.7 2.8 2.8"/></svg></button><button v-if="message.role === 'assistant' && message.content && message.status !== 'streaming'" class="copy-button icon-button like-button" :class="{ liked: likedIds.includes(message.id) }" :aria-pressed="likedIds.includes(message.id)" :aria-label="likedIds.includes(message.id) ? '取消点赞' : '点赞'" :title="likedIds.includes(message.id) ? '取消点赞' : '点赞'" @click="toggleLike(message.id)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10v10H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3Zm0 0 4-7a2 2 0 0 1 2 2v3h5.3a2 2 0 0 1 2 2.4l-1.4 7A2 2 0 0 1 17 19H7"/></svg></button><time v-if="message.createdAt">{{ messageTime(message.createdAt) }}</time></div></div></div>
        </div></div>
        <button v-if="!nearBottom" class="jump-bottom" @click="scrollBottom()">↓ 回到底部</button>
        <div class="composer-wrap"><div v-if="controller && !isStreaming" class="busy-notice" role="status">其他会话正在生成。<button type="button" @click="openChat(streamingId!)">查看生成中的会话</button><button type="button" @click="stop">停止生成</button></div><div v-if="editingId && current.messages.some(message => message.id === editingId)" class="busy-notice" role="status">正在编辑消息，请先保存或取消编辑。</div><form class="composer" @submit.prevent="send"><textarea ref="composerInput" v-model="draft" :disabled="current.messages.some(message => message.id === editingId)" rows="1" placeholder="输入消息，开始对话…" aria-label="输入消息" @keydown="onComposerKeydown" @input="resizeComposer" /><button v-if="isStreaming" class="send-button stop-button" type="button" @click="stop">■ <span>停止</span></button><button v-else class="send-button" type="submit" :disabled="!draft.trim() || !!controller || current.messages.some(message => message.id === editingId)">发送 <span>↑</span></button></form><div class="composer-hint"><button type="button" class="test-failure" :disabled="!!draft.trim() || !!editingId" title="输入框为空时可使用" @click="draft = `[fail] 测试失败重试 ${Date.now()}`">模拟失败重试</button><span>·</span>AI 生成的内容仅供参考 <span>·</span> Enter 发送，Shift + Enter 换行</div></div>
      </div>
    </main><div v-if="notice" class="storage-warning" role="status">{{ notice }}</div><div v-if="storageError" class="storage-warning">浏览器存储不可用，本次会话可能无法保存。</div>
  </div>
</template>
