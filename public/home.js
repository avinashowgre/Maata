// The public homepage. Its centrepiece is Maata's one rule, acted out: nothing happens until you say yes.
export const homeHtml = `<article class="home">
  <section class="hero">
    <div class="pitch">
      <h1>Nobody can message you until you say yes.</h1>
      <p class="lead">Maata is text chat for adults. Someone says hello, you decide, and only then can either of you write.</p>
      <div class="go"><a class="button" href="#join">Join with an invitation</a><p>Maata grows by invitation. Ask someone who’s already here for a link.</p></div>
    </div>
    <div class="demo" id="demo" role="group" aria-label="Try it: answer a request"></div>
  </section>
  <section class="words">
    <h2>Just words.</h2>
    <p>No photos, videos, files or calls. Nobody can send you a picture you didn’t ask for, and nobody can ring you. If a conversation stops being kind, you can end it, block them or report it.</p>
  </section>
  <section>
    <h2>How to join</h2>
    <ol class="steps">
      <li><b>Open an invite link</b><span>A member sends it to you. It works once.</span></li>
      <li><b>Pick a username</b><span>No email, phone number or password.</span></li>
      <li><b>Say hello</b><span>When they accept, you can both write.</span></li>
    </ol>
  </section>
  <section>
    <h2>Good to know</h2>
    <dl class="facts">
      <div><dt>Who can read my messages?</dt><dd>You and the person you’re talking to. Messages are locked on your phone and unlocked on theirs, so our server can’t read them. This is new and hasn’t been independently reviewed yet, so don’t share anything sensitive.</dd></div>
      <div><dt>What if I lose my phone?</dt><dd>Your account and chats are gone. They live only on your device, and there’s no way to recover them.</dd></div>
      <div><dt>What happens when I report someone?</dt><dd>A moderator reads only the messages you choose to share. Three confirmed strikes close an account.</dd></div>
      <div><dt>Who is it for?</dt><dd>Adults, 18 and over.</dd></div>
      <div><dt>What does it cost?</dt><dd>Nothing. There are no ads, and nothing is for sale.</dd></div>
    </dl>
  </section>
  <section class="close"><h2>Got a link?</h2><a class="button" href="#join">Join with an invitation</a></section>
</article>`;

const ask = `<div class="pair apart"><span class="avatar" data-tint="0" aria-hidden="true">S</span><span class="avatar" data-tint="3" aria-hidden="true">You</span></div><p class="line"><b>SkyWalker would like to talk</b></p><div class="actions"><button type="button" data-answer="yes">Accept</button><button type="button" class="secondary" data-answer="no">Decline</button></div>`;
const yes = `<div class="pair"><span class="avatar" data-tint="0" aria-hidden="true">S</span><span class="avatar" data-tint="3" aria-hidden="true">You</span></div><p class="line"><b>You both said yes</b></p><div class="talk"><div class="bubble starts ends"><span class="text">Hi! Thanks for saying yes 😊</span></div><div class="bubble mine starts ends"><span class="text">Hello! How’s your day going?</span></div></div><button type="button" class="secondary" data-answer="again">Try again</button>`;
const no = `<div class="pair gone"><span class="avatar" data-tint="3" aria-hidden="true">You</span></div><p class="line"><b>That’s the end of it</b></p><p>SkyWalker can’t message you or ask again. Only you can change your mind.</p><button type="button" class="secondary" data-answer="again">Try again</button>`;
export function startHome(root) {
  const demo = root.querySelector('#demo');
  demo.innerHTML = ask;
  demo.setAttribute('aria-live', 'polite');
  demo.addEventListener('click', e => {
    const answer = e.target.closest('[data-answer]')?.dataset.answer;
    if (!answer) return;
    demo.innerHTML = { yes, no, again: ask }[answer];
    demo.className = 'demo ' + answer;
    demo.querySelector('button').focus({ preventScroll: true });
  });
}
