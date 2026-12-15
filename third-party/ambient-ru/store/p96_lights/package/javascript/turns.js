// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE.
'use strict';
/**
 * turns.js: one request to the car at a time, for everything in Lights.
 *
 * The head unit's diagnostic transport takes one request and turns a second away while the first is under way. Lights has
 * several askers: the ambient colours, the search for the lights, a show, Lamps now, the coding read. Each on its own was
 * fine; together they refused each other, so a read came back empty and a show stopped at its first lamp.
 *
 *   allInTurn(require('./kit/diag').Diag);              once at the start: every link of this app in the one turn
 *   const diag = turns(await new Diag(...).init());     diag.physical(...) and diag.functional(...) as before, in turn
 *
 * allInTurn puts every link made in this app in the one turn, also those the library makes on its own: lib/ui.js reads the
 * car's paint code a few seconds after the start through a link of its own, and that read met Lights' reads of the body
 * controller (F192). turns() alone covers only the link it is given; on a link already in turn it changes nothing.
 *
 * A request's own time starts when its turn comes. A request that fails lets the next one go.
 */
let last = Promise.resolve();                 // one queue for the whole app
const MARK = '__p96InTurn';

function wrap(target, name) {
    const own = target[name];
    if (typeof own !== 'function' || own[MARK]) return;
    const inTurn = function () {
        const args = arguments, self = this, p = last.then(() => own.apply(self, args));
        last = p.catch(() => {});
        return p;
    };
    inTurn[MARK] = own;
    target[name] = inTurn;
}

function turns(diag) {
    wrap(diag, 'physical'); wrap(diag, 'functional');
    return diag;
}

/** Every link of this kind made in this app (Diag, and so ReadOnlyDiag, which sends through one) in the one turn. */
function allInTurn(Diag) {
    if (Diag && Diag.prototype) turns(Diag.prototype);
}

// Keep a bounded, cancellable series in one turn. In particular a queued
// discovery read cannot intervene between a dark write and its release.
// The callback checks current ownership *inside* the turn before sending.
function exclusive(diag, task) {
    const physical = diag.physical[MARK] || diag.physical;
    const run = last.then(() => task(physical.bind(diag)));
    last = run.catch(() => {});
    return run;
}

module.exports = { turns, allInTurn, exclusive };
