const demoSourceText = `A neural network is a machine learning model made from connected processing units, often called neurons. The network learns a mapping from inputs to outputs by adjusting the strengths of the connections between those units.

In a feedforward network, information moves through an input layer, one or more hidden layers, and an output layer. Each unit combines its inputs using weights and a bias, then applies an activation function. The activation function lets the network represent patterns beyond a simple linear relationship.

During training, the network compares its prediction with the correct answer using a loss function. Backpropagation applies the chain rule to calculate how each weight contributed to the error. An optimizer such as gradient descent then updates the weights to reduce that loss.

Overfitting happens when a model learns details of its training examples so closely that it performs poorly on new examples. A separate validation set can help detect this. Regularization and early stopping are common ways to reduce overfitting.`;

const demoNotebook = {
  id: 'demo-notebook',
  title: 'Machine learning basics',
  isDemo: true,
  sources: [{ id: 'demo-neural-notes', title: 'Neural networks — sample notes', text: demoSourceText, demo: true }],
  messages: [],
};

const storageKey = 'notebook-llm-data-v1';
const notebookList = document.querySelector('#notebook-list');
const sourceList = document.querySelector('#source-list');
const sourcePreview = document.querySelector('#source-preview');
const messageList = document.querySelector('#messages');
const chatScroll = document.querySelector('#chat-scroll');
const sourceDialog = document.querySelector('#source-dialog');
const sourceForm = document.querySelector('#source-form');
const questionForm = document.querySelector('#question-form');
const questionInput = document.querySelector('#question-input');

let state = loadState();
let selectedNotebookId = state.selectedNotebookId || state.notebooks[0].id;
let selectedSourceId = null;
let activeCitation = null;
let llmConfigured = false;

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved?.notebooks?.length) return saved;
  } catch { /* Use the sample notebook when stored data is unreadable. */ }
  return { notebooks: [structuredClone(demoNotebook)], selectedNotebookId: demoNotebook.id };
}

function saveState() {
  state.selectedNotebookId = selectedNotebookId;
  localStorage.setItem(storageKey, JSON.stringify(state));
}

function currentNotebook() {
  return state.notebooks.find((notebook) => notebook.id === selectedNotebookId) || state.notebooks[0];
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function svgIcon(name) {
  if (name === 'book') return '<svg viewBox="0 0 24 24"><path d="M5 4.75h14v14.5H5zM8 8h8M8 11.5h8M8 15h5"/></svg>';
  if (name === 'file') return '<svg viewBox="0 0 24 24"><path d="M6 3.75h8l4 4v12.5H6zM14 3.75v4h4M9 12h6M9 15.5h6"/></svg>';
  if (name === 'assistant') return '<svg viewBox="0 0 24 24"><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3M6 6l2.2 2.2m7.6 7.6L18 18M18 6l-2.2 2.2m-7.6 7.6L6 18"/><circle cx="12" cy="12" r="3.5"/></svg>';
  return '';
}

function countWords(text) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

function setMode() {
  const badge = document.querySelector('#mode-badge');
  const label = document.querySelector('#mode-label');
  badge.classList.toggle('connected', llmConfigured);
  label.textContent = llmConfigured ? 'Model connected' : 'Local evidence mode';
  document.querySelector('#composer-hint').textContent = llmConfigured
    ? 'Answers use notebook sources and include citations.'
    : 'Local mode finds matching passages in this notebook.';
}

async function checkConnection() {
  try {
    const response = await fetch('/api/notebook-llm/health');
    const status = await response.json();
    llmConfigured = response.ok && (status.llmConfigured || Boolean(
      status.services?.opencode || status.services?.openRouter || status.services?.gemini,
    ));
  } catch {
    llmConfigured = false;
  }
  setMode();
}

function renderNotebooks() {
  notebookList.innerHTML = state.notebooks.map((notebook) => `
    <button class="notebook-item ${notebook.id === selectedNotebookId ? 'active' : ''}" data-notebook-id="${escapeHtml(notebook.id)}">
      ${svgIcon('book')}<span>${escapeHtml(notebook.title)}</span>
    </button>`).join('');
  notebookList.querySelectorAll('[data-notebook-id]').forEach((button) => {
    button.addEventListener('click', () => {
      selectedNotebookId = button.dataset.notebookId;
      selectedSourceId = null;
      activeCitation = null;
      render();
    });
  });
}

function renderSuggestions() {
  const notebook = currentNotebook();
  const suggestions = !notebook.sources.length
    ? []
    : notebook.isDemo
      ? ['How does a neural network learn?', 'Explain backpropagation in simple terms', 'What is overfitting, and how can it be reduced?']
      : ['Summarize the main ideas in my sources', 'Which concepts should I review?', 'What evidence supports the key claims?'];
  const host = document.querySelector('#suggestions');
  if (!suggestions.length) {
    host.innerHTML = '<div class="empty-sources">Add a source to start asking questions. The assistant answers from material in this notebook.</div>';
    return;
  }
  host.innerHTML = suggestions.map((suggestion) => `<button class="suggestion" data-question="${escapeHtml(suggestion)}"><span>${escapeHtml(suggestion)}</span><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>`).join('');
  host.querySelectorAll('[data-question]').forEach((button) => button.addEventListener('click', () => ask(button.dataset.question)));
}

function renderSources() {
  const notebook = currentNotebook();
  document.querySelector('#source-count').textContent = `Ask questions grounded in ${notebook.sources.length} ${notebook.sources.length === 1 ? 'source' : 'sources'}.`;
  document.querySelector('#source-count-small').textContent = String(notebook.sources.length);
  if (!notebook.sources.length) {
    sourceList.innerHTML = '<div class="preview-empty">No sources added yet. Add notes or a text file to begin.</div>';
    sourcePreview.innerHTML = '';
    return;
  }
  if (!notebook.sources.some((source) => source.id === selectedSourceId)) selectedSourceId = notebook.sources[0].id;
  sourceList.innerHTML = notebook.sources.map((source) => `
    <article class="source-card ${source.id === selectedSourceId ? 'selected' : ''}" data-source-card="${escapeHtml(source.id)}" tabindex="0" role="button" aria-label="Open ${escapeHtml(source.title)}">
      <div class="source-card-main"><span class="file-icon">${svgIcon('file')}</span><div><div class="source-card-title">${escapeHtml(source.title)}</div><div class="source-card-meta">${countWords(source.text)} words${source.demo ? ' · sample source' : ''}</div></div></div>
      <button class="source-remove" data-remove-source="${escapeHtml(source.id)}" aria-label="Remove ${escapeHtml(source.title)}" title="Remove source">${'<svg viewBox="0 0 24 24"><path d="M5 7h14M10 11v6m4-6v6M7.5 7l.7 13h7.6l.7-13M9 7V4h6v3"/></svg>'}</button>
    </article>`).join('');
  sourceList.querySelectorAll('[data-source-card]').forEach((card) => {
    const selectCard = () => { selectedSourceId = card.dataset.sourceCard; activeCitation = null; renderSources(); };
    card.addEventListener('click', (event) => { if (!event.target.closest('[data-remove-source]')) selectCard(); });
    card.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); selectCard(); } });
  });
  sourceList.querySelectorAll('[data-remove-source]').forEach((button) => button.addEventListener('click', (event) => {
    event.stopPropagation();
    const sourceId = button.dataset.removeSource;
    const target = currentNotebook().sources.find((source) => source.id === sourceId);
    if (!target || !window.confirm(`Remove “${target.title}” from this notebook?`)) return;
    currentNotebook().sources = currentNotebook().sources.filter((source) => source.id !== sourceId);
    selectedSourceId = null;
    activeCitation = null;
    saveState();
    render();
  }));

  const source = notebook.sources.find((item) => item.id === selectedSourceId);
  if (!source) return;
  const paragraphs = source.text.split(/\n\s*\n/).filter(Boolean);
  sourcePreview.innerHTML = `<h3 class="preview-title">${escapeHtml(source.title)}</h3><p class="preview-subtitle">${source.demo ? 'Sample text · ' : ''}${countWords(source.text)} words</p><div class="preview-copy">${paragraphs.map((paragraph, index) => `<p id="passage-${escapeHtml(source.id)}-${index}" class="${activeCitation?.sourceId === source.id && activeCitation?.excerpt === paragraph ? 'highlighted' : ''}">${escapeHtml(paragraph)}</p>`).join('')}</div>`;
  if (activeCitation?.sourceId === source.id) {
    const index = paragraphs.indexOf(activeCitation.excerpt);
    const passage = document.querySelector(`#passage-${CSS.escape(source.id)}-${index}`);
    passage?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function renderMessageText(message) {
  const citations = new Map((message.citations || []).map((citation) => [citation.ref, citation]));
  const safeText = escapeHtml(message.text);
  const parts = safeText.split(/(\[S\d+\])/g);
  return parts.map((part) => {
    const ref = part.slice(1, -1);
    const citation = citations.get(ref);
    if (!citation || part !== `[${ref}]`) return part;
    return `<button class="citation" data-citation="${escapeHtml(ref)}" data-source-id="${escapeHtml(citation.sourceId)}" title="Open ${escapeHtml(citation.title)}">${escapeHtml(ref)}</button>`;
  }).join('');
}

function renderMessages() {
  const notebook = currentNotebook();
  document.querySelector('#welcome-card').hidden = notebook.messages.length > 0;
  messageList.innerHTML = notebook.messages.map((message, index) => `
    <article class="message">
      <div class="message-question"><div class="question-bubble">${escapeHtml(message.question)}</div></div>
      <div class="answer-block"><div class="assistant-mark">${svgIcon('assistant')}</div><div><div class="answer-content">${renderMessageText(message)}</div><div class="answer-meta">${message.mode === 'llm' ? 'Model answer · grounded in your sources' : 'Local evidence answer · matching source passages'}</div></div></div>
    </article>`).join('');
  messageList.querySelectorAll('[data-citation]').forEach((button) => button.addEventListener('click', () => {
    const message = notebook.messages.find((entry) => entry.citations?.some((citation) => citation.ref === button.dataset.citation && citation.sourceId === button.dataset.sourceId));
    const citation = message?.citations?.find((entry) => entry.ref === button.dataset.citation && entry.sourceId === button.dataset.sourceId);
    if (!citation) return;
    activeCitation = { sourceId: citation.sourceId, excerpt: citation.excerpt };
    selectedSourceId = citation.sourceId;
    renderSources();
    if (window.innerWidth <= 720) document.querySelector('#source-panel').classList.add('open');
  }));
  if (notebook.messages.length) chatScroll.scrollTop = chatScroll.scrollHeight;
}

function render() {
  const notebook = currentNotebook();
  document.querySelector('#current-notebook-title').textContent = notebook.title;
  document.querySelector('#welcome-title').textContent = notebook.title;
  renderNotebooks();
  renderSources();
  renderSuggestions();
  renderMessages();
}

function tokenize(text) {
  const stopWords = new Set(['about', 'after', 'again', 'also', 'and', 'are', 'can', 'could', 'does', 'for', 'from', 'have', 'how', 'into', 'its', 'just', 'more', 'most', 'not', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'this', 'through', 'what', 'when', 'where', 'which', 'with', 'would', 'your']);
  return (text.toLowerCase().match(/[a-z0-9-]{3,}/g) || []).filter((word) => !stopWords.has(word));
}

function findRelevantPassages(question) {
  const queryWords = [...new Set(tokenize(question))];
  const passages = currentNotebook().sources.flatMap((source) => source.text.split(/\n\s*\n/).filter(Boolean).map((text) => ({ source, text })));
  return passages.map((passage) => {
    const words = tokenize(passage.text);
    const wordSet = new Set(words);
    const overlap = queryWords.filter((word) => wordSet.has(word)).length;
    const phraseBonus = question.length > 10 && passage.text.toLowerCase().includes(question.toLowerCase()) ? 2 : 0;
    return { ...passage, score: overlap + phraseBonus };
  }).filter((passage) => passage.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
}

function makeCitationMap(passages) {
  return passages.map((passage, index) => ({
    ref: `S${index + 1}`,
    sourceId: passage.source.id,
    title: passage.source.title,
    excerpt: passage.text,
  }));
}

function localAnswer(question, passages, citations) {
  if (!passages.length) return 'I could not find a matching passage in this notebook. Add a relevant source or try a different wording.';
  const sorted = [...passages].sort((a, b) => b.score - a.score);
  const uniqueSources = [...new Set(sorted.map((passage) => passage.source.id))];
  const relevantCitations = citations.filter((citation) => uniqueSources.includes(citation.sourceId));
  const evidence = relevantCitations.slice(0, 2).map((citation) => {
    const source = currentNotebook().sources.find((item) => item.id === citation.sourceId);
    const passage = sorted.find((item) => item.source.id === citation.sourceId && item.text === citation.excerpt);
    return `${passage.text} [${citation.ref}]`;
  });
  return `The most relevant material in your notebook says:\n\n${evidence.join('\n\n')}`;
}

async function ask(question) {
  const cleanQuestion = question.trim();
  if (!cleanQuestion || !currentNotebook().sources.length) return;
  questionInput.value = '';
  questionInput.style.height = 'auto';
  const passages = findRelevantPassages(cleanQuestion);
  const citations = makeCitationMap(passages);
  const answer = { question: cleanQuestion, text: '', citations, mode: 'local' };
  currentNotebook().messages.push(answer);
  const submitButton = questionForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  answer.text = 'Looking through your sources…';
  renderMessages();
  try {
    if (llmConfigured) {
      const response = await fetch('/api/notebook-llm/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: cleanQuestion,
          context: passages.map((passage, index) => ({ ref: citations[index].ref, title: passage.source.title, text: passage.text })),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : result.error?.message || 'The model request failed.');
      answer.text = result.answer;
      answer.mode = 'llm';
      const usedRefs = [...answer.text.matchAll(/\[(S\d+)\]/g)].map((match) => match[1]);
      answer.citations = citations.filter((citation) => usedRefs.includes(citation.ref));
    } else {
      answer.text = localAnswer(cleanQuestion, passages, citations);
    }
  } catch (error) {
    answer.text = `${localAnswer(cleanQuestion, passages, citations)}\n\nThe model connection failed: ${error.message}`;
    answer.mode = 'local';
  }
  saveState();
  renderMessages();
  submitButton.disabled = false;
  questionInput.focus();
}

function openSourceDialog() {
  sourceForm.reset();
  document.querySelector('#source-error').textContent = '';
  sourceDialog.showModal();
  document.querySelector('#source-title').focus();
}

document.querySelector('#new-notebook').addEventListener('click', () => {
  const title = window.prompt('Name your notebook');
  if (!title?.trim()) return;
  const notebook = { id: crypto.randomUUID(), title: title.trim().slice(0, 60), sources: [], messages: [] };
  state.notebooks.push(notebook);
  selectedNotebookId = notebook.id;
  selectedSourceId = null;
  activeCitation = null;
  saveState();
  render();
});

document.querySelectorAll('#add-source-header, #add-source-side').forEach((button) => button.addEventListener('click', openSourceDialog));
document.querySelectorAll('[data-close-dialog]').forEach((button) => button.addEventListener('click', () => sourceDialog.close()));
sourceDialog.addEventListener('click', (event) => { if (event.target === sourceDialog) sourceDialog.close(); });
document.querySelector('#source-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const error = document.querySelector('#source-error');
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  if (!isPdf && !/\.(txt|md)$/i.test(file.name)) {
    error.textContent = 'Choose a PDF, .txt, or .md file.';
    event.target.value = '';
    return;
  }
  if (file.size > 2.8 * 1024 * 1024) {
    error.textContent = 'Keep each PDF under 2.8 MB.';
    event.target.value = '';
    return;
  }
  document.querySelector('#source-title').value ||= file.name.replace(/\.(pdf|txt|md)$/i, '');
  try {
    if (isPdf) {
      error.textContent = 'Extracting PDF text…';
      const response = await fetch('/api/notebook-llm/extract-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/pdf' },
        body: file,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : result.error?.message || 'Could not extract this PDF.');
      document.querySelector('#source-text').value = result.text;
      error.textContent = 'PDF text extracted. Review it below before adding the source.';
    } else {
      document.querySelector('#source-text').value = await file.text();
      error.textContent = '';
    }
  } catch (exception) {
    error.textContent = exception.message;
  }
});
sourceForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const title = document.querySelector('#source-title').value.trim();
  const text = document.querySelector('#source-text').value.trim();
  const error = document.querySelector('#source-error');
  if (!text) { error.textContent = 'Choose a text file or paste source text.'; return; }
  if (text.length > 500_000) { error.textContent = 'This source is too large. Keep each source under 500,000 characters.'; return; }
  const source = { id: crypto.randomUUID(), title: title || 'Untitled source', text };
  currentNotebook().sources.push(source);
  selectedSourceId = source.id;
  activeCitation = null;
  saveState();
  sourceDialog.close();
  render();
});

questionForm.addEventListener('submit', (event) => {
  event.preventDefault();
  ask(questionInput.value);
});
questionInput.addEventListener('input', () => {
  questionInput.style.height = 'auto';
  questionInput.style.height = `${Math.min(questionInput.scrollHeight, 125)}px`;
});
questionInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); questionForm.requestSubmit(); }
});
document.querySelector('#mobile-sources').addEventListener('click', () => document.querySelector('#source-panel').classList.toggle('open'));

render();
checkConnection();
