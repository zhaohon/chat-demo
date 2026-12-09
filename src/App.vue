<script setup lang="ts">
import { ref, computed, nextTick, watch, onBeforeUnmount } from 'vue'

type Role = 'user' | 'assistant'
type Status = 'streaming' | 'done' | 'stopped' | 'error'
interface Message { id: string; role: Role; content: string; status?: Status }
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
const controller = ref<AbortController | null>(null)
const streamingId = ref<string | null>(null)
const scrollArea = ref<HTMLElement | null>(null)
const nearBottom = ref(true)
const storageError = ref(false)
const current = computed(() => conversations.value.find(c => c.id === currentId.value))
const sorted = computed(() => [...conversations.value].sort((a, b) => b.updatedAt - a.updatedAt))
const isStreaming = computed(() => streamingId.value === currentId.value)
watch(conversations, value => {
  try { localStorage.setItem(KEY, JSON.stringify(value)); storageError.value = false } catch { storageError.value = true }
}, { deep: true })
function newChat() {
  const now = Date.now()
  const chat: Conversation = { id: id(), title: '新会话', createdAt: now, updatedAt: now, messages: [] }
  conversations.value.unshift(chat); currentId.value = chat.id; draft.value = ''; nearBottom.value = true
}
function openChat(chatId: string) { currentId.value = chatId; draft.value = ''; nearBottom.value = true; scrollBottom() }
function back() { currentId.value = null; draft.value = '' }
function scrollBottom(force = true) { nextTick(() => { if (scrollArea.value && (force || nearBottom.value)) scrollArea.value.scrollTop = scrollArea.value.scrollHeight }) }
function onScroll() { const el = scrollArea.value; if (el) nearBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }
function formatDate(time: number) { return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(time) }
function send() {
  const text = draft.value.trim(), chat = current.value
  if (!text || !chat || controller.value) return
  chat.messages.push({ id: id(), role: 'user', content: text })
  if (chat.title === '新会话') chat.title = text.slice(0, 24) + (text.length > 24 ? '…' : '')
  chat.updatedAt = Date.now(); draft.value = ''; nearBottom.value = true; scrollBottom()
  void generate(chat)
}
async function generate(chat: Conversation, position = chat.messages.length) {
  if (controller.value) return
  const assistant: Message = { id: id(), role: 'assistant', content: '', status: 'streaming' }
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
      if (typeof item === 'object' && item !== null && 'content' in item && typeof item.content === 'string') { message.content += item.content; scrollBottom(false) }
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
    chat.updatedAt = Date.now(); controller.value = null; streamingId.value = null; scrollBottom(false)
  }
}
function retry(message: Message) {
  const chat = current.value
  if (!chat || controller.value) return
  const index = chat.messages.findIndex(m => m.id === message.id)
  if (index < 0) return
  chat.messages.splice(index, 1); nearBottom.value = true; void generate(chat, index)
}
function stop() { controller.value?.abort() }
onBeforeUnmount(() => controller.value?.abort())
</script>

<template>
  <div class="app-shell">
    <header class="topbar"><div class="brand"><span class="brand-mark">✳</span><span>轻聊</span><span class="brand-divider"></span><span class="brand-subtitle">AI 对话空间</span></div><span class="top-note"><span class="status-dot"></span> 随时开始对话</span></header>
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
        <div class="chat-header"><button class="back" aria-label="返回会话列表" @click="back">←</button><div class="chat-title"><span>当前会话</span><h1>{{ current.title }}</h1></div><button class="subtle-button" @click="newChat">＋ <span>新建会话</span></button></div>
        <div ref="scrollArea" class="message-scroll" @scroll="onScroll"><div class="messages">
          <div v-if="!current.messages.length" class="chat-welcome"><div class="welcome-icon">✳</div><div class="eyebrow">A LITTLE SPACE FOR IDEAS</div><h2>你好，今天想聊些什么？</h2><p>提出问题、探索想法，或者随便聊聊。</p></div>
          <div v-for="message in current.messages" :key="message.id" class="message" :class="message.role"><div class="avatar">{{ message.role === 'user' ? '我' : '✳' }}</div><div class="message-body"><div class="message-label">{{ message.role === 'user' ? '你' : '轻聊 AI' }}</div><div class="message-content">{{ message.content || (message.status === 'streaming' ? '正在思考…' : '') }}</div><div v-if="message.status === 'stopped'" class="message-status">已停止生成</div><div v-if="message.status === 'error'" class="message-status error">回复中断，请检查服务连接。 <button @click="retry(message)" :disabled="!!controller">重试</button></div></div></div>
        </div></div>
        <button v-if="!nearBottom" class="jump-bottom" @click="scrollBottom()">↓ 回到底部</button>
        <div class="composer-wrap"><form class="composer" @submit.prevent="send"><textarea v-model="draft" rows="1" placeholder="输入消息，开始对话…" aria-label="输入消息" @keydown.enter.exact.prevent="send" /><button v-if="isStreaming" class="send-button stop-button" type="button" @click="stop">■ <span>停止</span></button><button v-else class="send-button" type="submit" :disabled="!draft.trim() || !!controller">发送 <span>↑</span></button></form><div class="composer-hint">AI 生成的内容仅供参考 <span>·</span> Enter 发送，Shift + Enter 换行</div></div>
      </div>
    </main><div v-if="storageError" class="storage-warning">浏览器存储不可用，本次会话可能无法保存。</div>
  </div>
</template>
