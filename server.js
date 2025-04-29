// server.js
require('dotenv').config(); // Load environment variables from .env file
const express = require('express');
const session = require('express-session');
const { OAuth2Client } = require('google-auth-library');
const { google } = require('googleapis');

const app = express();
const port = process.env.PORT || 3000;

// --- View Engine ---
app.set('view engine', 'ejs');

// --- Configuration ---
const oauth2Client = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.REDIRECT_URI
);

// 1. Session Middleware (needs to come before middleware/routes using sessions)
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: true,
    cookie: { secure: false }, // Set to true if using HTTPS
  })
);

// 2. Body Parsers
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// 3. Define Global Middleware Functions

// Middleware to set login status on ALL requests (DOES NOT REDIRECT)
function isLoggedIn(req, res, next) {
  console.log(
    `[isLoggedIn] Path: ${req.url}, Session Tokens Exist: ${!!req.session
      .tokens}`
  );
  if (req.session.tokens) {
    // Optional: Add logic here to check if token is expired and refresh if needed
    oauth2Client.setCredentials(req.session.tokens); // Set credentials for potential use later in the request
    res.locals.loggedIn = true;
  } else {
    res.locals.loggedIn = false;
  }
  next();
}

// Middleware to PROTECT specific routes (DOES REDIRECT)
function ensureLoggedIn(req, res, next) {
  console.log(
    `[ensureLoggedIn] Path: ${req.url}, Session Tokens Exist: ${!!req.session
      .tokens}`
  );
  if (!req.session.tokens) {
    console.log('[ensureLoggedIn] No tokens, redirecting to /');
    return res.redirect('/'); // Redirect to home/login page if not authenticated
  }
  // If tokens exist, make sure client has credentials set for this request
  oauth2Client.setCredentials(req.session.tokens);
  res.locals.loggedIn = true; // Also set here for consistency in protected routes
  console.log('[ensureLoggedIn] Tokens found, calling next()');
  next();
}

// 4. Apply Global Middleware
app.use(isLoggedIn); // Apply the global status checker to ALL routes

// --- Route to display the form ---
app.get('/recommendations', ensureLoggedIn, (req, res) => {
  // Render an EJS view named 'recommendations.ejs'
  // Pass loggedIn status potentially
  res.render('recommendations', {
    loggedIn: res.locals.loggedIn,
    results: null,
    error: null,
  });
});

// --- Routes ---

// Root route: Show login link or basic dashboard
app.get('/', (req, res) => {
  console.log(`[/ Route] Handling request. LoggedIn: ${res.locals.loggedIn}`);
  if (res.locals.loggedIn) {
    res.send(`
           <h1>Welcome!</h1>
           <p>You are logged in.</p>
           <a href="/logout">Logout</a>
           <br><br>
           <a href="/recommendations">Get Recommendations</a>
         `);
  } else {
    res.send(`
           <h1>YouTube Music Discover Clone</h1>
           <a href="/auth/google">Login with Google</a>
         `);
  }
});

// Route to display the recommendations form (Protected)
// ensureLoggedIn middleware is applied directly here
app.get('/recommendations', ensureLoggedIn, (req, res) => {
  console.log('[/recommendations GET Route] Handling request.');
  res.render('recommendations', {
    // loggedIn is already set by middleware (global isLoggedIn or specific ensureLoggedIn)
    loggedIn: res.locals.loggedIn,
    results: null,
    error: null,
  });
});

// Authentication routes
app.get('/auth/google', (req, res) => {
  // console.log('[/auth/google Route] Redirecting to Google Auth URL');
  const scopes = [
    'https://www.googleapis.com/auth/youtube', // Scope to manage YouTube playlists
    'https://www.googleapis.com/auth/userinfo.profile', // Basic profile info (optional)
    'https://www.googleapis.com/auth/userinfo.email', // Email info (optional)
  ];
  const authorizeUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline', // Request a refresh token
    scope: scopes, // <--- THIS LINE IS CRUCIAL
    prompt: 'consent', // Force consent screen for refresh token on first login
  });
  // *** STEP 3: LOG THE URL (FOR DEBUGGING) ***
  console.log('Generated Auth URL:', authorizeUrl); // Add this line
  res.redirect(authorizeUrl);
});

app.get('/oauth2callback', async (req, res) => {
  const code = req.query.code; // The authorization code

  if (!code) {
    return res.status(400).send('Authorization code missing.');
  }

  try {
    // Exchange the code for tokens
    const { tokens } = await oauth2Client.getToken(code);

    // Store tokens securely in the session
    req.session.tokens = tokens; // Includes access_token, refresh_token, scope, token_type, expiry_date

    // Optionally fetch user profile info here if needed
    // const ticket = await oauth2Client.verifyIdToken({ idToken: tokens.id_token, audience: process.env.GOOGLE_CLIENT_ID });
    // const payload = ticket.getPayload();
    // req.session.userInfo = { name: payload.name, email: payload.email, picture: payload.picture };

    console.log('Tokens obtained and stored in session:', req.session.tokens);

    // Redirect to the main page or a dashboard
    res.redirect('/');
  } catch (error) {
    console.error('Error exchanging code for tokens:', error.message);
    // Check if the error is due to trying to exchange an already used code
    if (error.response?.data?.error === 'invalid_grant') {
      res
        .status(400)
        .send(
          'Authorization code has already been used or is invalid. Please try logging in again.'
        );
    } else {
      res.status(500).send('Authentication failed.');
    }
  }
});

// Logout route
app.get('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      console.error('Error destroying session:', err);
      return res.status(500).send('Could not log out.');
    }
    res.redirect('/');
  });
});

// Route to handle form submission (Protected)
// ensureLoggedIn middleware is applied directly here
app.post('/recommendations', ensureLoggedIn, async (req, res) => {
  console.log('[/recommendations POST Route] Handling request.');
  const submittedArtists = req.body.artists;

  // *** ADD THIS LOGGING ***
  console.log('--- Debugging Artists ---');
  console.log('Raw req.body:', req.body);
  console.log(
    'Value of req.body.artists (submittedArtists):',
    submittedArtists
  );
  console.log('Type of submittedArtists:', typeof submittedArtists);
  console.log(
    'Is submittedArtists an array?:',
    Array.isArray(submittedArtists)
  );
  // *** END LOGGING ***

  const artists = Array.isArray(submittedArtists)
    ? submittedArtists.filter((a) => a && a.trim() !== '')
    : [submittedArtists].filter((a) => a && a.trim() !== '');

  // *** ADD MORE LOGGING ***
  console.log('Processed artists variable:', artists);
  console.log('Type of artists variable:', typeof artists);
  console.log('Is artists variable an array?:', Array.isArray(artists));
  console.log('--- End Debugging Artists ---');
  // *** END LOGGING ***

  if (artists.length === 0) {
    return res.render('recommendations', {
      loggedIn: true,
      results: [],
      error: 'Please enter at least one artist.',
    });
  }

  // Use the correct variable 'youtube' and method 'search.list'
  const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
  let recommendations = [];
  let errorMessage = null;

  try {
    console.log(
      `Searching for artists: ${
        Array.isArray(artists)
          ? artists.join(', ')
          : 'Error: artists is not an array!'
      }`
    );

    for (const artist of artists) {
      const searchQuery = `${artist} official music video`;
      console.log(`Searching YouTube for: ${searchQuery}`);

      // *** CORRECTED API CALL HERE ***
      const response = await youtube.search.list({
        part: 'snippet',
        q: searchQuery,
        type: 'video',
        maxResults: 2,
      });

      console.log(`Found ${response.data.items.length} results for ${artist}`);
      if (response.data.items && response.data.items.length > 0) {
        response.data.items.forEach((item) => {
          // Avoid duplicates based on videoId
          if (!recommendations.some((rec) => rec.videoId === item.id.videoId)) {
            recommendations.push({
              videoId: item.id.videoId,
              title: item.snippet.title,
              channelTitle: item.snippet.channelTitle,
              thumbnail: item.snippet.thumbnails.default.url,
            });
          }
        });
      }
    } // End loop
    console.log(`Total recommendations found: ${recommendations.length}`);
  } catch (error) {
    console.error(
      'Error inside POST /recommendations try block (might be inaccurate if error was before try):',
      error
    );
    errorMessage = 'Could not fetch recommendations from YouTube.'; // Keep generic message for user
    console.error('Error searching YouTube:', error);
    // Handle potential quota errors specifically
    if (error.response && error.response.status === 403) {
      errorMessage = 'YouTube API quota exceeded. Please try again later.';
    } else if (error.message.includes('invalid_grant')) {
      errorMessage =
        'Authentication error. Please try logging out and back in.';
      // Clear potentially bad tokens from session
      delete req.session.tokens;
    } else {
      errorMessage = 'Could not fetch recommendations from YouTube.';
    }
    recommendations = []; // Clear any partial results on error
  }

  res.render('recommendations', {
    loggedIn: res.locals.loggedIn, // Pass loggedIn status
    results: recommendations,
    error: errorMessage,
  });
});

// --- Start Server ---
app.listen(port, () => {
  console.log(`Server listening at http://localhost:${port}`);
});
