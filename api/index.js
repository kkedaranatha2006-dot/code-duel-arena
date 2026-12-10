import express from 'express';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';

const app = express();
app.use(cors());
app.use(express.json());

const supabase = createClient(
  process.env.SUPABASE_URL || '',
  process.env.SUPABASE_SERVICE_ROLE_KEY || ''
);

const generateRoomCode = () =>
  Math.random().toString(36).substring(2, 6).toUpperCase();

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'CodeDuel Arena API' });
});

app.post('/api/matches', async (req, res) => {
  try {
    const { playerName } = req.body;
    if (!playerName?.trim()) {
      return res.status(400).json({ error: 'Player name required' });
    }

    const roomCode = generateRoomCode();
    const { data, error } = await supabase
      .from('matches')
      .insert({
        room_code: roomCode,
        player1_name: playerName.trim(),
        status: 'waiting'
      })
      .select()
      .single();

    if (error) throw error;
    res.json({ match: data, role: 'player1' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/matches/join', async (req, res) => {
  try {
    const { roomCode, playerName } = req.body;
    const code = roomCode?.trim().toUpperCase();

    const { data: existing, error: fetchErr } = await supabase
      .from('matches')
      .select('*')
      .eq('room_code', code)
      .single();

    if (fetchErr || !existing) {
      return res.status(404).json({ error: 'Room code not found' });
    }
    if (existing.player2_name) {
      return res.status(400).json({ error: 'Room already has 2 players' });
    }

    const { data, error } = await supabase
      .from('matches')
      .update({
        player2_name: playerName.trim(),
        status: 'active'
      })
      .eq('id', existing.id)
      .select()
      .single();

    if (error) throw error;
    res.json({ match: data, role: 'player2' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/challenges/:round', async (req, res) => {
  try {
    const round = Number(req.params.round);
    const { data, error } = await supabase
      .from('challenges')
      .select('id, title, language, code_snippet, points')
      .eq('id', round)
      .single();

    if (error || !data) {
      return res.status(404).json({ error: 'Challenge not found' });
    }
    res.json({ challenge: data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/matches/:id/submit', async (req, res) => {
  try {
    const { id } = req.params;
    const { role, answer, timeLeft } = req.body;

    const { data: match, error: mErr } = await supabase
      .from('matches')
      .select('*')
      .eq('id', id)
      .single();

    if (mErr || !match || match.status !== 'active') {
      return res.status(400).json({ error: 'Match is not active' });
    }

    const { data: challenge } = await supabase
      .from('challenges')
      .select('*')
      .eq('id', match.current_round)
      .single();

    const normalize = (str) => String(str || '').trim().replace(/\s+/g, ' ');
    const isCorrect = normalize(answer) === normalize(challenge.expected_output);

    if (!isCorrect) {
      return res.json({
        correct: false,
        message: 'Wrong output! Check spacing/values and try again.'
      });
    }

    const speedBonus = Math.max(0, Math.min(50, Math.round(Number(timeLeft) || 0)));
    const earned = challenge.points + speedBonus;

    const { count: totalChallenges } = await supabase
      .from('challenges')
      .select('*', { count: 'exact', head: true });

    const nextRound = match.current_round + 1;
    const isFinished = nextRound > (totalChallenges || 5);

    const updates = {
      current_round: isFinished ? match.current_round : nextRound,
      status: isFinished ? 'finished' : 'active'
    };

    if (role === 'player1') {
      updates.player1_score = match.player1_score + earned;
    } else {
      updates.player2_score = match.player2_score + earned;
    }

    const { data: updatedMatch, error: uErr } = await supabase
      .from('matches')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (uErr) throw uErr;

    res.json({
      correct: true,
      earned,
      match: updatedMatch
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

if (process.env.NODE_ENV !== 'production') {
  app.listen(3000, () => console.log('Express API running on http://localhost:3000'));
}

export default app;