// server/server.js
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "http://localhost:3000",
    methods: ["GET", "POST"]
  }
});

app.use(cors());
app.use(express.json());

// Game state storage
const games = new Map();
const waitingPlayers = [];

// Game class
class Game {
  constructor(player1Id, player2Id) {
    this.id = `game_${Date.now()}`;
    this.player1 = { id: player1Id, score: 0, y: 250 };
    this.player2 = { id: player2Id, score: 0, y: 250 };
    this.ball = {
      x: 400,
      y: 300,
      dx: 4,
      dy: 4,
      speed: 4
    };
    this.gameOver = false;
    this.winner = null;
  }

  update() {
    if (this.gameOver) return;

    // Update ball position
    this.ball.x += this.ball.dx;
    this.ball.y += this.ball.dy;

    // Ball collision with top/bottom walls
    if (this.ball.y <= 8 || this.ball.y >= 592) {
      this.ball.dy *= -1;
    }

    // Ball collision with player 1 paddle (left side)
    if (this.ball.x <= 35 && 
        this.ball.x >= 20 &&
        this.ball.y >= this.player1.y &&
        this.ball.y <= this.player1.y + 100) {
      this.ball.dx = Math.abs(this.ball.dx) * 1.05;
      const hitPos = (this.ball.y - (this.player1.y + 50)) / 50;
      this.ball.dy = hitPos * this.ball.speed;
    }

    // Ball collision with player 2 paddle (right side)
    if (this.ball.x >= 765 && 
        this.ball.x <= 780 &&
        this.ball.y >= this.player2.y &&
        this.ball.y <= this.player2.y + 100) {
      this.ball.dx = -Math.abs(this.ball.dx) * 1.05;
      const hitPos = (this.ball.y - (this.player2.y + 50)) / 50;
      this.ball.dy = hitPos * this.ball.speed;
    }

    // Score points - Player 2 scores (ball went past player 1)
    if (this.ball.x <= 0) {
      this.player2.score++;
      this.resetBall();
      if (this.player2.score >= 7) {
        this.gameOver = true;
        this.winner = this.player2.id;
      }
    }

    // Score points - Player 1 scores (ball went past player 2)
    if (this.ball.x >= 800) {
      this.player1.score++;
      this.resetBall();
      if (this.player1.score >= 7) {
        this.gameOver = true;
        this.winner = this.player1.id;
      }
    }
  }

  resetBall() {
    this.ball.x = 400;
    this.ball.y = 300;
    this.ball.dx = (Math.random() > 0.5 ? 1 : -1) * this.ball.speed;
    this.ball.dy = (Math.random() - 0.5) * this.ball.speed;
  }

  movePaddle(playerId, direction) {
    const player = playerId === this.player1.id ? this.player1 : this.player2;
    
    if (direction === 'up' && player.y > 0) {
      player.y -= 8;
    } else if (direction === 'down' && player.y < 500) {
      player.y += 8;
    }
  }

  getState() {
    return {
      ball: this.ball,
      player1: { y: this.player1.y, score: this.player1.score },
      player2: { y: this.player2.y, score: this.player2.score },
      gameOver: this.gameOver,
      winner: this.winner
    };
  }
}

// Socket.io connection handling
io.on('connection', (socket) => {
  console.log(`✅ Player connected: ${socket.id}`);

  // Handle player looking for a game
  socket.on('findGame', () => {
    if (waitingPlayers.length > 0) {
      // Match with waiting player
      const opponent = waitingPlayers.shift();
      const game = new Game(socket.id, opponent.id);
      games.set(game.id, game);

      // Join both players to game room
      socket.join(game.id);
      opponent.join(game.id);

      // Notify players
      io.to(socket.id).emit('gameStart', {
        gameId: game.id,
        playerNumber: 1,
        opponentId: opponent.id
      });

      io.to(opponent.id).emit('gameStart', {
        gameId: game.id,
        playerNumber: 2,
        opponentId: socket.id
      });

      console.log(`🎮 Game started: ${game.id}`);

      // Start game loop (60 FPS)
      const gameLoop = setInterval(() => {
        game.update();
        io.to(game.id).emit('gameState', game.getState());

        if (game.gameOver) {
          clearInterval(gameLoop);
          console.log(`🏁 Game ended: ${game.id}`);
          setTimeout(() => {
            games.delete(game.id);
          }, 5000);
        }
      }, 1000 / 60);

    } else {
      // Add to waiting list
      waitingPlayers.push(socket);
      socket.emit('waiting');
      console.log(`⏳ Player waiting: ${socket.id}`);
    }
  });

  // Handle paddle movement
  socket.on('movePaddle', ({ gameId, direction }) => {
    const game = games.get(gameId);
    if (game && !game.gameOver) {
      game.movePaddle(socket.id, direction);
    }
  });

  // Handle disconnect
  socket.on('disconnect', () => {
    console.log(`❌ Player disconnected: ${socket.id}`);
    
    // Remove from waiting list
    const index = waitingPlayers.findIndex(p => p.id === socket.id);
    if (index !== -1) {
      waitingPlayers.splice(index, 1);
    }

    // End any active games
    games.forEach((game, gameId) => {
      if (game.player1.id === socket.id || game.player2.id === socket.id) {
        io.to(gameId).emit('opponentDisconnected');
        games.delete(gameId);
      }
    });
  });
});

// Start server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📡 Waiting for players...`);
});