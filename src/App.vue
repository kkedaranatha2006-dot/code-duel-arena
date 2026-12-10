<script setup>
import { ref, computed, onUnmounted } from 'vue';
import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL || '',
  import.meta.env.VITE_SUPABASE_ANON_KEY || ''
);

const playerName = ref('');
const roomCodeInput = ref('');
const match = ref(null);
const role = ref('');
const challenge = ref(null);
const answer = ref('');
const statusMsg = ref('');
const isError = ref(false);
const busy = ref(false);
const secondsLeft = ref(45);

let clockId = null;
let channel = null;

const p1Share = computed(() => {
  if (!match.value) return 50;
  const total = match.value.player1_score + match.value.player2_score;
  if (total === 0) return 50;
  return Math.min(90, Math.max(10, Math.round((match.value.player1_score / total) * 100)));
});

const duelOutcome = computed(() => {
  if (!match.value) return '';
  if (match.value.player1_score > match.value.player2_score) {
    return `${match.value.player1_name} Wins!`;
  }
  if (match.value.player2_score > match.value.player1_score) {
    return `${match.value.player2_name} Wins!`;
  }
  return 'Tie Match!';
});

function startClock() {
  clearInterval(clockId);
  secondsLeft.value = 45;
  clockId = setInterval(() => {
    if (secondsLeft.value > 0) secondsLeft.value -= 1;
  }, 1000);
}

async function fetchRound(roundNumber) {
  const res = await fetch(`/api/challenges/${roundNumber}`);
  const data = await res.json();
  if (res.ok && data.challenge) {
    challenge.value = data.challenge;
    answer.value = '';
    startClock();
  }
}

function listenToSupabaseMatch(matchId) {
  if (channel) supabase.removeChannel(channel);
  channel = supabase
    .channel(`duel-${matchId}`)
    .on(
      'postgres_changes',
      { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${matchId}` },
      (payload) => {
        const oldRound = match.value?.current_round;
        const oldStatus = match.value?.status;
        match.value = payload.new;

        if (
          payload.new.status === 'active' &&
          (oldStatus === 'waiting' || payload.new.current_round !== oldRound)
        ) {
          fetchRound(payload.new.current_round);
        }
        if (payload.new.status === 'finished') {
          clearInterval(clockId);
        }
      }
    )
    .subscribe();
}

async function createMatch() {
  if (!playerName.value.trim() || busy.value) return;
  busy.value = true;
  statusMsg.value = '';
  try {
    const res = await fetch('/api/matches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerName: playerName.value.trim() })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not create room');
    match.value = data.match;
    role.value = data.role;
    listenToSupabaseMatch(data.match.id);
  } catch (err) {
    isError.value = true;
    statusMsg.value = err.message;
  } finally {
    busy.value = false;
  }
}

async function joinMatch() {
  if (!playerName.value.trim() || !roomCodeInput.value.trim() || busy.value) return;
  busy.value = true;
  statusMsg.value = '';
  try {
    const res = await fetch('/api/matches/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        playerName: playerName.value.trim(),
        roomCode: roomCodeInput.value.trim().toUpperCase()
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not join room');
    match.value = data.match;
    role.value = data.role;
    listenToSupabaseMatch(data.match.id);
    await fetchRound(data.match.current_round);
  } catch (err) {
    isError.value = true;
    statusMsg.value = err.message;
  } finally {
    busy.value = false;
  }
}

async function sendAnswer() {
  if (!answer.value.trim() || !match.value || busy.value) return;
  busy.value = true;
  statusMsg.value = '';
  try {
    const res = await fetch(`/api/matches/${match.value.id}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: role.value,
        answer: answer.value,
        timeLeft: secondsLeft.value
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Submission failed');

    if (!data.correct) {
      isError.value = true;
      statusMsg.value = data.message;
    } else {
      isError.value = false;
      statusMsg.value = `Correct! +${data.earned} pts`;
      match.value = data.match;
      if (data.match.status === 'active') {
        await fetchRound(data.match.current_round);
      } else {
        clearInterval(clockId);
      }
    }
  } catch (err) {
    isError.value = true;
    statusMsg.value = err.message;
  } finally {
    busy.value = false;
  }
}

onUnmounted(() => {
  clearInterval(clockId);
  if (channel) supabase.removeChannel(channel);
});
</script>

<template>
  <main class="min-h-screen bg-[#171717] text-neutral-100 p-6 max-w-3xl mx-auto">
    <header class="flex items-center justify-between border-b border-neutral-800 pb-4 mb-6">
      <div>
        <h1 class="text-2xl font-bold tracking-tight">CodeDuel Arena</h1>
        <p class="text-xs text-neutral-400">Vue.js + Express.js + Supabase Realtime</p>
      </div>
      <span
        v-if="match"
        class="px-3 py-1 rounded bg-[#06110C] border border-emerald-700 text-emerald-300 font-mono text-sm"
      >
        Room: {{ match.room_code }}
      </span>
    </header>

    <section v-if="!match" class="grid md:grid-cols-2 gap-6">
      <div class="bg-neutral-900 border border-neutral-800 rounded-xl p-5 space-y-4">
        <h2 class="font-semibold text-lg">Create Duel Room</h2>
        <input
          v-model="playerName"
          type="text"
          placeholder="Your name"
          class="w-full px-3 py-2 rounded bg-[#171717] border border-neutral-700"
        />
        <button
          @click="createMatch"
          :disabled="busy"
          class="w-full py-2.5 rounded font-semibold bg-[#A31C1B] hover:bg-red-700 disabled:opacity-50"
        >
          Create Room
        </button>
      </div>

      <div class="bg-neutral-900 border border-neutral-800 rounded-xl p-5 space-y-4">
        <h2 class="font-semibold text-lg">Join Duel Room</h2>
        <input
          v-model="playerName"
          type="text"
          placeholder="Your name"
          class="w-full px-3 py-2 rounded bg-[#171717] border border-neutral-700"
        />
        <input
          v-model="roomCodeInput"
          type="text"
          maxlength="4"
          placeholder="4-letter code"
          class="w-full px-3 py-2 rounded bg-[#171717] border border-neutral-700 uppercase font-mono"
        />
        <button
          @click="joinMatch"
          :disabled="busy"
          class="w-full py-2.5 rounded font-semibold bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50"
        >
          Join Match
        </button>
      </div>
    </section>

    <section v-else class="space-y-6">
      <div class="bg-neutral-900 border border-neutral-800 rounded-xl p-4 space-y-3">
        <div class="flex justify-between text-sm font-semibold">
          <span>{{ match.player1_name }}: {{ match.player1_score }} pts</span>
          <span class="text-neutral-400">Round {{ match.current_round }}</span>
          <span>{{ match.player2_name || 'Waiting...' }}: {{ match.player2_score }} pts</span>
        </div>
        <div class="w-full h-3 rounded-full overflow-hidden bg-[#A31C1B] flex">
          <div
            class="bg-emerald-500 transition-all duration-300"
            :style="{ width: `${p1Share}%` }"
          ></div>
        </div>
      </div>

      <div
        v-if="match.status === 'waiting'"
        class="bg-neutral-900 border border-neutral-800 rounded-xl p-6 text-center space-y-2"
      >
        <p class="text-lg font-medium">Share code <span class="font-mono text-emerald-400">{{ match.room_code }}</span> with Player 2</p>
        <p class="text-sm text-neutral-400">Match starts automatically once Player 2 joins.</p>
      </div>

      <div
        v-else-if="match.status === 'active' && challenge"
        class="bg-neutral-900 border border-neutral-800 rounded-xl p-5 space-y-4"
      >
        <div class="flex items-center justify-between">
          <span class="text-xs uppercase tracking-wider px-2.5 py-1 rounded bg-neutral-800 text-emerald-300">
            {{ challenge.language }} — {{ challenge.title }}
          </span>
          <span class="font-mono text-sm text-amber-300">{{ secondsLeft }}s</span>
        </div>

        <pre class="bg-[#171717] border border-neutral-800 rounded-lg p-4 overflow-x-auto text-sm font-mono text-neutral-200">{{ challenge.code_snippet }}</pre>

        <form @submit.prevent="sendAnswer" class="flex gap-3">
          <input
            v-model="answer"
            type="text"
            placeholder="Type exact output..."
            class="flex-1 px-3 py-2 rounded bg-[#171717] border border-neutral-700 font-mono"
          />
          <button
            type="submit"
            :disabled="busy"
            class="px-5 py-2 rounded font-semibold bg-[#A31C1B] hover:bg-red-700 disabled:opacity-50"
          >
            Submit
          </button>
        </form>
      </div>

      <div
        v-else-if="match.status === 'finished'"
        class="bg-[#06110C] border border-emerald-700 rounded-xl p-6 text-center space-y-2"
      >
        <h2 class="text-2xl font-bold text-emerald-300">{{ duelOutcome }}</h2>
        <p class="text-sm text-neutral-300">
          {{ match.player1_name }} ({{ match.player1_score }}) vs {{ match.player2_name }} ({{ match.player2_score }})
        </p>
      </div>
    </section>

    <p
      v-if="statusMsg"
      class="mt-4 text-sm font-medium"
      :class="isError ? 'text-red-400' : 'text-emerald-400'"
    >
      {{ statusMsg }}
    </p>
  </main>
</template>