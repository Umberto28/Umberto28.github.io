/* ==========================================================================
   GIRA LA RUOTA DI CAPODANNO — ruota-script.js
   --------------------------------------------------------------------------
   Mini web app 100% statica: nessun backend, nessun account.

   COME FUNZIONA (in breve)
   1. Dati: all'avvio si cercano le impostazioni salvate nel browser
      (localStorage, chiave CONFIG.chiaveStorage). Se non ci sono, si carica
      assets/data/prove.json (composizione predefinita + catalogo prove).
   2. Struttura dati (in prove.json e localStorage):
        {
          "spicchi": { "minigioco": x, "imprevisto": x, "bonus": 1 },
          "prove": [
            {
              "id": "imp-1",                 // identificativo univoco
              "titolo": "Brindisi lampo",    // titolo grande nel pop-up
              "descrizione": "…",            // spiegazione nel pop-up
              "categoria": "imprevisto",      // chiave di CATEGORIE (sotto)
              "giocatori": 0                 // quanti giocatori scegliere a caso (0 = tutti)
            }
          ]
        }
   3. Ruota e pesca casuale:
      - Sugli spicchi compare SOLO il nome della categoria ("MINIGIOCO",
        "IMPREVISTO", "BONUS").
      - Tutti gli spicchi hanno la stessa ampiezza (2π / totaleSpicchi) e
        vengono alternati automaticamente (es. x minigioco + x imprevisto +
        1 bonus = 11 spicchi: minigioco alternato a imprevisto/bonus).
      - Quando la ruota si ferma su una categoria, viene pescata a caso una
        prova di quella categoria dal catalogo, senza ripetizioni finché non
        sono uscite tutte (poi il "mazzo" di quella categoria si rimescola).
   4. La ruota è disegnata UNA volta su <canvas>; durante il giro si ruota
      solo l'elemento via CSS transform (fluido anche su smartphone).
   5. Audio: tutti i suoni sono sintetizzati con la Web Audio API (nessun mp3).
   6. Giocatori: al primo avvio un pop-up obbligatorio chiede da 2 a 15 nomi
      (salvati in localStorage, chiave CONFIG.chiaveGiocatori). Ogni prova
      indica quanti giocatori coinvolgere ("giocatori": 0 = tutti); vengono
      scelti a rotazione equa: chi non ha ancora giocato ha la precedenza.

   DOVE MODIFICARE
   - Categorie, colori, etichette e spicchi predefiniti -> costante CATEGORIE.
   - Tempi di rotazione, numero di giri -> costante CONFIG.
   - Composizione iniziale e catalogo prove -> assets/data/prove.json.
   ========================================================================== */

(() => {
	'use strict';

	/* ----------------------------------------------------------------------
	   CONFIGURAZIONE GENERALE
	   ---------------------------------------------------------------------- */
	const CONFIG = {
		percorsoJSON: 'assets/data/prove.json',   // dati predefiniti
		chiaveStorage: 'ruotaCapodanno.dati.v3',  // salvataggio locale nel browser
		chiaveAudio: 'ruotaCapodanno.audio',      // preferenza audio on/off
		chiaveGiocatori: 'ruotaCapodanno.giocatori.v1', // elenco giocatori della serata
		minimoGiocatori: 2,        // giocatori minimi richiesti
		massimoGiocatori: 15,      // giocatori massimi ammessi
		lunghezzaMaxNome: 20,      // caratteri massimi per nome
		durataGiro: 5600,          // durata del giro in ms (+ fino a 800 ms casuali)
		durataGiroRidotta: 2200,   // durata se l'utente preferisce meno animazioni
		giriMinimi: 5,             // giri completi minimi prima di fermarsi
		giriMassimi: 7,            // giri completi massimi
		minimoSpicchi: 2,          // servono almeno 2 spicchi per girare
		massimoSpicchiPerCat: 20,  // limite per singola categoria nel pannello
		ritardoRisultato: 450      // pausa (ms) tra lo stop e il pop-up
	};

	/* ----------------------------------------------------------------------
	   MAPPA DELLE CATEGORIE  <-- MODIFICA QUI colori / nomi / spicchi
	   ----------------------------------------------------------------------
	   - La CHIAVE (es. "minigioco") è usata in prove.json ("spicchi" e
	     campo "categoria" delle prove).
	   - etichetta:          scritta sullo spicchio e badge del pop-up.
	   - etichettaPlurale:   nome nella legenda e nel pannello di modifica.
	   - colore:             colore neon dello spicchio, dei badge e dei titoli.
	   - spicchiPredefiniti: numero di spicchi se prove.json non lo indica.
	   - intensita:          quanto è "pieno" il colore verso il bordo (0–1).
	   ---------------------------------------------------------------------- */
	const CATEGORIE = {
		minigioco: {
			etichetta: 'Minigioco',
			etichettaPlurale: 'Minigiochi',
			colore: '#ff2e93', // magenta / rosa neon
			spicchiPredefiniti: 4,
			intensita: 0.9
		},
		imprevisto: {
			etichetta: 'Imprevisto',
			etichettaPlurale: 'Imprevisti',
			colore: '#00f5d4', // ciano neon
			spicchiPredefiniti: 3,
			intensita: 0.9
		},
		bonus: {
			etichetta: 'Bonus',
			etichettaPlurale: 'Bonus',
			colore: '#ffd60a', // oro neon
			spicchiPredefiniti: 1,
			intensita: 0.9
		}
	};

	const CHIAVI_CATEGORIE = Object.keys(CATEGORIE);
	const CATEGORIA_RIPIEGO = CHIAVI_CATEGORIE[0];

	/** Dati minimi usati solo se prove.json non è raggiungibile (es. pagina aperta con file://). */
	const DATI_EMERGENZA = {
		spicchi: { minigioco: 4, imprevisto: 3, bonus: 1 },
		prove: [
			{ id: 'e1', titolo: 'Brindisi lampo', descrizione: 'Improvvisa un brindisi di 20 secondi!', categoria: 'imprevisto' },
			{ id: 'e2', titolo: "Mimo dell'anno", descrizione: "Mima un evento dell'anno: gli altri devono indovinare in 60 secondi.", categoria: 'minigioco' },
			{ id: 'e3', titolo: 'Jolly di mezzanotte', descrizione: 'Puoi saltare una prova futura o regalarla a un altro giocatore!', categoria: 'bonus' }
		]
	};

	const DUE_PI = Math.PI * 2;
	const riduciMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

	/* ----------------------------------------------------------------------
	   STATO DELL'APP
	   ---------------------------------------------------------------------- */
	const stato = {
		spicchiPerCategoria: {}, // { minigioco: 6, imprevisto: 4, bonus: 1 }
		prove: [],               // catalogo prove: [{ id, titolo, descrizione, categoria }]
		spicchi: [],             // [{ categoria, inizio, fine, ampiezza }] orari da "ore 12"
		uscite: {},              // { [categoria]: Set<id> } prove già pescate nel giro di mazzo corrente
		ultimaUscita: {},        // { [categoria]: id } per evitare la stessa prova 2 volte di fila al rimescolo
		rotazione: 0,            // rotazione corrente della ruota (radianti, senso orario)
		inGiro: false,
		indiceSotto: -1,         // spicchio attualmente sotto il puntatore (per il tic-tac)
		giocatori: [],           // nomi dei giocatori della serata
		giaScelti: new Set()     // giocatori già chiamati nel giro di rotazione corrente
	};

	/* ----------------------------------------------------------------------
	   RIFERIMENTI AL DOM
	   ---------------------------------------------------------------------- */
	const $ = (selettore) => document.querySelector(selettore);
	const el = {
		ruota: $('#ruota'),
		canvas: $('#ruota-canvas'),
		puntatore: $('#puntatore'),
		anno: $('#anno'),
		btnGira: $('#btn-gira'),
		btnAudio: $('#btn-audio'),
		btnModifica: $('#btn-modifica'),
		avviso: $('#avviso'),
		// Modale risultato
		modaleRisultato: $('#modale-risultato'),
		risBadge: $('#ris-badge'),
		risMazzo: $('#ris-mazzo'),
		risTitolo: $('#ris-titolo'),
		risDescrizione: $('#ris-descrizione'),
		risGiocatori: $('#ris-giocatori'),
		risGiocatoriElenco: $('#ris-giocatori-elenco'),
		coriandoli: $('#coriandoli'),
		// Modale giocatori
		modaleGiocatori: $('#modale-giocatori'),
		formGiocatori: $('#form-giocatori'),
		gioNota: $('#gio-nota'),
		gioElenco: $('#gio-elenco'),
		gioErrore: $('#gio-errore'),
		btnGioAggiungi: $('#btn-gio-aggiungi'),
		btnGioAnnulla: $('#btn-gio-annulla'),
		// Pannello modifica
		modaleModifica: $('#modale-modifica'),
		btnChiudiModifica: $('#btn-chiudi-modifica'),
		riepilogo: $('#riepilogo'),
		titoloGiocatori: $('#titolo-giocatori'),
		elencoGiocatori: $('#elenco-giocatori'),
		btnCambiaGiocatori: $('#btn-cambia-giocatori'),
		composizione: $('#composizione'),
		btnNuova: $('#btn-nuova'),
		form: $('#form-prova'),
		titoloForm: $('#titolo-form'),
		btnAnnulla: $('#btn-annulla'),
		elenco: $('#elenco-prove'),
		btnRipristina: $('#btn-ripristina'),
		tplProva: $('#tpl-prova')
	};

	/* ----------------------------------------------------------------------
	   UTILITÀ
	   ---------------------------------------------------------------------- */
	/** Modulo sempre positivo (utile per gli angoli). */
	const modulo = (a, m) => ((a % m) + m) % m;

	/** Numero casuale in [0, 1) da sorgente crittografica (più equo di Math.random). */
	function casuale() {
		if (window.crypto && window.crypto.getRandomValues) {
			return window.crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
		}
		return Math.random();
	}

	/** Decelerazione morbida: veloce all'inizio, lentissima alla fine (suspense!). */
	const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);

	/** "#00f5d4" -> [0, 245, 212] */
	function hexInRgb(hex) {
		const h = hex.replace('#', '');
		const pieno = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
		const n = parseInt(pieno, 16);
		return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
	}

	const categoriaDi = (chiave) => CATEGORIE[chiave] || CATEGORIE[CATEGORIA_RIPIEGO];

	/** Applica a un elemento le variabili CSS del colore di categoria. */
	function applicaColoreCategoria(elemento, chiave) {
		const cat = categoriaDi(chiave);
		elemento.dataset.categoria = chiave;
		elemento.style.setProperty('--cat', cat.colore);
		elemento.style.setProperty('--cat-rgb', hexInRgb(cat.colore).join(' '));
	}

	function generaId() {
		return 'p-' + Date.now().toString(36) + '-' + Math.floor(casuale() * 1e6).toString(36);
	}

	function totaleSpicchi() {
		return CHIAVI_CATEGORIE.reduce((somma, k) => somma + (stato.spicchiPerCategoria[k] || 0), 0);
	}

	/* ----------------------------------------------------------------------
	   AUDIO — Web Audio API (nessun file esterno)
	   ---------------------------------------------------------------------- */
	const suoni = {
		ctx: null,
		uscita: null,
		attivo: leggiPreferenzaAudio(),

		/**
		 * Crea/sblocca l'AudioContext. Va chiamato dentro un gesto dell'utente
		 * (tocco, clic, tasto): iOS e Android bloccano l'audio finché non avviene.
		 */
		sblocca() {
			const AC = window.AudioContext || window.webkitAudioContext;
			if (!AC) return;
			if (!this.ctx) {
				this.ctx = new AC();
				this.uscita = this.ctx.createGain();
				this.uscita.gain.value = 0.7;
				this.uscita.connect(this.ctx.destination);
				// Trucco per iOS: riprodurre un buffer muto "sblocca" l'uscita audio.
				const buffer = this.ctx.createBuffer(1, 1, 22050);
				const sorgente = this.ctx.createBufferSource();
				sorgente.buffer = buffer;
				sorgente.connect(this.ctx.destination);
				sorgente.start(0);
			}
			if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
		},

		pronto() {
			if (!this.attivo) return false;
			this.sblocca();
			return !!this.ctx;
		},

		/** Suona una singola nota con inviluppo percussivo. */
		tono({ freq, freqFinale = null, inizio = 0, durata = 0.1, tipo = 'sine', volume = 0.2, attacco = 0.004 }) {
			const ctx = this.ctx;
			const t = ctx.currentTime + inizio;
			const osc = ctx.createOscillator();
			const gain = ctx.createGain();
			osc.type = tipo;
			osc.frequency.setValueAtTime(freq, t);
			if (freqFinale) osc.frequency.exponentialRampToValueAtTime(freqFinale, t + durata);
			gain.gain.setValueAtTime(0.0001, t);
			gain.gain.exponentialRampToValueAtTime(volume, t + attacco);
			gain.gain.exponentialRampToValueAtTime(0.0001, t + durata);
			osc.connect(gain).connect(this.uscita);
			osc.start(t);
			osc.stop(t + durata + 0.03);
		},

		/** 1) Clic dei pulsanti: piccolo "blip" discendente. */
		click() {
			if (!this.pronto()) return;
			this.tono({ freq: 680, freqFinale: 340, durata: 0.09, tipo: 'triangle', volume: 0.22 });
			this.tono({ freq: 1360, durata: 0.03, tipo: 'sine', volume: 0.05 });
		},

		/** 2) Tic del puntatore al passaggio di ogni spicchio. */
		tick() {
			if (!this.pronto()) return;
			this.tono({ freq: 2100, freqFinale: 950, durata: 0.035, tipo: 'triangle', volume: 0.16, attacco: 0.002 });
		},

		/** 3) Accordo di vittoria (più brillante e lungo per il bonus). */
		vittoria(bonus) {
			if (!this.pronto()) return;
			if (!bonus) {
				// Arpeggio Do maggiore + accordo finale
				[523.25, 659.25, 783.99].forEach((f, i) =>
					this.tono({ freq: f, inizio: i * 0.09, durata: 0.3, tipo: 'triangle', volume: 0.17 }));
				[523.25, 659.25, 783.99, 1046.5].forEach((f) =>
					this.tono({ freq: f, inizio: 0.3, durata: 0.7, tipo: 'sine', volume: 0.07, attacco: 0.02 }));
				return;
			}
			// Bonus: arpeggio ascendente più alto, accordo lungo e "scintille"
			[783.99, 1046.5, 1318.51, 1567.98, 2093].forEach((f, i) =>
				this.tono({ freq: f, inizio: i * 0.07, durata: 0.32, tipo: 'triangle', volume: 0.15 }));
			[1046.5, 1318.51, 1567.98, 2093].forEach((f) =>
				this.tono({ freq: f, inizio: 0.38, durata: 1.2, tipo: 'sine', volume: 0.065, attacco: 0.03 }));
			for (let i = 0; i < 7; i++) {
				this.tono({ freq: 2600 + casuale() * 1800, inizio: 0.45 + i * 0.11, durata: 0.09, tipo: 'sine', volume: 0.05 });
			}
		}
	};

	function leggiPreferenzaAudio() {
		try {
			return localStorage.getItem(CONFIG.chiaveAudio) !== '0';
		} catch {
			return true;
		}
	}

	function aggiornaPulsanteAudio() {
		el.btnAudio.dataset.attivo = String(suoni.attivo);
		el.btnAudio.setAttribute('aria-label', suoni.attivo ? 'Disattiva audio' : 'Attiva audio');
		el.btnAudio.title = suoni.attivo ? 'Audio attivo' : 'Audio disattivato';
	}

	function alternaAudio() {
		suoni.attivo = !suoni.attivo;
		try {
			localStorage.setItem(CONFIG.chiaveAudio, suoni.attivo ? '1' : '0');
		} catch { /* la preferenza vale solo per questa sessione */ }
		aggiornaPulsanteAudio();
		suoni.click(); // suona solo quando l'audio viene riattivato
	}

	/* ----------------------------------------------------------------------
	   DATI: normalizzazione, localStorage, prove.json
	   ---------------------------------------------------------------------- */
	function spicchiPredefiniti() {
		const mappa = {};
		CHIAVI_CATEGORIE.forEach((k) => { mappa[k] = CATEGORIE[k].spicchiPredefiniti; });
		return mappa;
	}

	function normalizzaSpicchi(grezzo) {
		const base = spicchiPredefiniti();
		if (!grezzo || typeof grezzo !== 'object') return base;
		const risultato = {};
		let somma = 0;
		for (const k of CHIAVI_CATEGORIE) {
			const v = Math.round(Number(grezzo[k]));
			const valido = Number.isFinite(v) ? Math.max(0, Math.min(CONFIG.massimoSpicchiPerCat, v)) : base[k];
			risultato[k] = valido;
			somma += valido;
		}
		return somma >= CONFIG.minimoSpicchi ? risultato : base;
	}

	function normalizzaProve(elenco) {
		if (!Array.isArray(elenco)) return [];
		const idVisti = new Set();
		return elenco
			.map((p) => {
				if (!p || typeof p !== 'object') return null;
				const titolo = String(p.titolo ?? '').trim();
				if (!titolo) return null;
				const categoria = CATEGORIE[p.categoria] ? p.categoria : CATEGORIA_RIPIEGO;
				let id = p.id !== undefined && p.id !== null && String(p.id).trim() ? String(p.id) : generaId();
				if (idVisti.has(id)) id = generaId();
				idVisti.add(id);
				return {
					id,
					titolo,
					descrizione: String(p.descrizione ?? '').trim(),
					categoria,
					giocatori: normalizzaNumeroGiocatori(p.giocatori)
				};
			})
			.filter(Boolean);
	}

	function normalizzaDati(dati) {
		if (Array.isArray(dati)) {
			return { spicchi: spicchiPredefiniti(), prove: normalizzaProve(dati) };
		}
		return {
			spicchi: normalizzaSpicchi(dati && dati.spicchi),
			prove: normalizzaProve(dati && dati.prove)
		};
	}

	function leggiDaStorage() {
		try {
			const grezzo = localStorage.getItem(CONFIG.chiaveStorage);
			if (!grezzo) return null;
			const dati = normalizzaDati(JSON.parse(grezzo));
			return dati.prove.length ? dati : null;
		} catch {
			return null;
		}
	}

	function salvaInStorage() {
		try {
			localStorage.setItem(CONFIG.chiaveStorage, JSON.stringify({
				versione: 2,
				salvatoIl: new Date().toISOString(),
				spicchi: stato.spicchiPerCategoria,
				prove: stato.prove
			}));
		} catch {
			mostraAvviso('Attenzione: non riesco a salvare nel browser (navigazione privata?). Le modifiche valgono solo finché la pagina resta aperta.');
		}
	}

	async function caricaPredefiniti() {
		const risposta = await fetch(CONFIG.percorsoJSON, { cache: 'no-store' });
		if (!risposta.ok) throw new Error('HTTP ' + risposta.status);
		const dati = normalizzaDati(await risposta.json());
		if (!dati.prove.length) throw new Error('prove.json non contiene prove valide');
		return dati;
	}

	/** localStorage -> prove.json -> set di emergenza. */
	async function inizializzaDati() {
		const salvati = leggiDaStorage();
		if (salvati) {
			stato.spicchiPerCategoria = salvati.spicchi;
			stato.prove = salvati.prove;
			return;
		}
		try {
			const predefiniti = await caricaPredefiniti();
			stato.spicchiPerCategoria = predefiniti.spicchi;
			stato.prove = predefiniti.prove;
		} catch (errore) {
			console.warn('Impossibile caricare prove.json:', errore);
			const emergenza = normalizzaDati(DATI_EMERGENZA);
			stato.spicchiPerCategoria = emergenza.spicchi;
			stato.prove = emergenza.prove;
			mostraAvviso('Non riesco a leggere prove.json (apri la pagina da un server web). Uso un set di prove di emergenza.');
		}
	}

	/* ----------------------------------------------------------------------
	   GIOCATORI: salvataggio, scelta a rotazione equa
	   ---------------------------------------------------------------------- */
	/** Campo "giocatori" di una prova: intero da 0 (= tutti) a massimoGiocatori. */
	function normalizzaNumeroGiocatori(valore) {
		const n = Math.round(Number(valore));
		return Number.isFinite(n) && n > 0 ? Math.min(n, CONFIG.massimoGiocatori) : 0;
	}

	/** Testo breve per il numero di giocatori di una prova. */
	function descriviGiocatori(n) {
		if (!n) return 'Tutti';
		return n === 1 ? '1 giocatore' : `${n} giocatori`;
	}

	function leggiGiocatori() {
		try {
			const dati = JSON.parse(localStorage.getItem(CONFIG.chiaveGiocatori) || 'null');
			if (!dati || !Array.isArray(dati.giocatori)) return;
			const visti = new Set();
			const nomi = dati.giocatori
				.map((n) => String(n ?? '').trim().slice(0, CONFIG.lunghezzaMaxNome))
				.filter((n) => {
					const chiave = n.toLocaleLowerCase('it');
					if (!n || visti.has(chiave)) return false;
					visti.add(chiave);
					return true;
				})
				.slice(0, CONFIG.massimoGiocatori);
			if (nomi.length < CONFIG.minimoGiocatori) return;
			stato.giocatori = nomi;
			stato.giaScelti = new Set((dati.giaScelti || []).filter((n) => nomi.includes(n)));
		} catch { /* elenco non valido: verrà richiesto di nuovo */ }
	}

	function salvaGiocatori() {
		try {
			localStorage.setItem(CONFIG.chiaveGiocatori, JSON.stringify({
				versione: 1,
				giocatori: stato.giocatori,
				giaScelti: [...stato.giaScelti]
			}));
		} catch { /* l'elenco vale solo finché la pagina resta aperta */ }
	}

	/** Mescola un array (Fisher–Yates) restituendone una copia. */
	function mescola(elenco) {
		const copia = [...elenco];
		for (let i = copia.length - 1; i > 0; i--) {
			const j = Math.floor(casuale() * (i + 1));
			[copia[i], copia[j]] = [copia[j], copia[i]];
		}
		return copia;
	}

	/**
	 * Sceglie `n` giocatori a caso con ROTAZIONE EQUA: prima chi non è ancora
	 * stato chiamato; quando tutti hanno giocato, il giro ricomincia.
	 * Se `n` è maggiore o uguale ai giocatori presenti, tocca a tutti.
	 */
	function scegliGiocatori(n) {
		const tutti = stato.giocatori;
		if (n >= tutti.length) return mescola(tutti);

		let disponibili = tutti.filter((g) => !stato.giaScelti.has(g));
		let scelti;
		if (disponibili.length >= n) {
			scelti = mescola(disponibili).slice(0, n);
		} else {
			// Prendiamo tutti quelli rimasti, poi ricominciamo il giro per completare
			scelti = mescola(disponibili);
			stato.giaScelti.clear();
			disponibili = tutti.filter((g) => !scelti.includes(g));
			scelti = scelti.concat(mescola(disponibili).slice(0, n - scelti.length));
		}
		scelti.forEach((g) => stato.giaScelti.add(g));
		if (stato.giaScelti.size >= tutti.length) stato.giaScelti.clear();
		salvaGiocatori();
		return scelti;
	}

	/* ----------------------------------------------------------------------
	   GEOMETRIA DELLA RUOTA E ALTERNANZA DEGLI SPICCHI
	   ---------------------------------------------------------------------- */
	/**
	 * Dispone gli spicchi sulla ruota alternando le categorie nel modo più
	 * uniforme possibile.
	 * Con 6 minigioco, 4 imprevisto, 1 bonus (totale 11) produce:
	 *   M, I, M, I, M, B, M, I, M, I, M
	 * cioè minigioco sempre alternato a imprevisto/bonus, con il bonus al centro.
	 */
	function disponiSpicchi(mappa) {
		const voci = CHIAVI_CATEGORIE
			.map((cat) => ({ cat, n: mappa[cat] || 0 }))
			.filter((v) => v.n > 0)
			.sort((a, b) => b.n - a.n);

		const totale = voci.reduce((s, v) => s + v.n, 0);
		if (!totale) return [];
		if (voci.length === 1) return Array(totale).fill(voci[0].cat);

		const dominante = voci[0];
		const restoTotale = totale - dominante.n;

		// Caso 1: una categoria occupa almeno metà ruota (es. 6 minigioco su 11).
		// Distribuiamo le altre categorie in modo simmetrico (es. I, I, B, I, I)
		// e le intercaliamo con la categoria dominante.
		if (dominante.n >= restoTotale) {
			const altre = [];
			for (let i = 1; i < voci.length; i++) {
				const { cat, n } = voci[i];
				for (let j = 0; j < n; j++) {
					altre.push({ cat, pos: (j + 0.5) / n, ordine: i });
				}
			}
			altre.sort((a, b) => a.pos - b.pos || a.ordine - b.ordine);

			const insieme = [];
			for (let j = 0; j < dominante.n; j++) {
				insieme.push({ cat: dominante.cat, pos: (j + 0.5) / dominante.n, prio: 0 });
			}
			for (let j = 0; j < altre.length; j++) {
				insieme.push({ cat: altre[j].cat, pos: (j + 0.5) / altre.length, prio: 1 });
			}
			insieme.sort((a, b) => a.pos - b.pos || a.prio - b.prio);
			return insieme.map((x) => x.cat);
		}

		// Caso 2: nessuna categoria supera la metà.
		// Algoritmo goloso che evita adiacenze anche tra l'ultimo e il primo spicchio.
		const residui = new Map(voci.map((v) => [v.cat, v.n]));
		const risultato = [];
		let prima = null;
		let ultima = null;

		while (risultato.length < totale) {
			let scelta = null;
			for (const [cat, rimasti] of residui) {
				if (rimasti <= 0 || cat === ultima) continue;
				const migliori = scelta === null ? -1 : residui.get(scelta);
				if (rimasti > migliori || (rimasti === migliori && cat === prima)) {
					scelta = cat;
				}
			}
			if (scelta === null) scelta = ultima;
			risultato.push(scelta);
			if (prima === null) prima = scelta;
			residui.set(scelta, residui.get(scelta) - 1);
			ultima = scelta;
		}
		return risultato;
	}

	/**
	 * Calcola gli angoli di tutti gli spicchi (ampiezza uguale = 2π / N).
	 * Gli angoli sono misurati in senso orario partendo da "ore 12".
	 */
	function calcolaSpicchi() {
		const sequenza = disponiSpicchi(stato.spicchiPerCategoria);
		const n = sequenza.length;
		if (!n) {
			stato.spicchi = [];
			return;
		}
		const ampiezza = DUE_PI / n;
		stato.spicchi = sequenza.map((categoria, i) => ({
			categoria,
			inizio: i * ampiezza,
			fine: (i + 1) * ampiezza,
			ampiezza
		}));
	}

	/**
	 * Indice dello spicchio sotto il puntatore (fisso a "ore 12").
	 * Se la ruota è ruotata di `rot` in senso orario, sotto il puntatore c'è
	 * il punto della ruota con angolo (-rot) mod 2π.
	 */
	function indiceSottoPuntatore(rot) {
		const a = modulo(-rot, DUE_PI);
		for (let i = 0; i < stato.spicchi.length; i++) {
			if (a >= stato.spicchi[i].inizio && a < stato.spicchi[i].fine) return i;
		}
		return stato.spicchi.length - 1;
	}

	/* ----------------------------------------------------------------------
	   PESCA CASUALE DAL CATALOGO (mazzo senza ripetizioni per categoria)
	   ---------------------------------------------------------------------- */
	function pulisciMazzi() {
		const idValidi = new Set(stato.prove.map((p) => p.id));
		for (const k of Object.keys(stato.uscite)) {
			stato.uscite[k].forEach((id) => {
				if (!idValidi.has(id)) stato.uscite[k].delete(id);
			});
		}
	}

	function pescaProva(categoria) {
		const catalogo = stato.prove.filter((p) => p.categoria === categoria);
		if (!catalogo.length) return { prova: null, indice: 0, totale: 0, rimescolato: false };

		if (!stato.uscite[categoria]) stato.uscite[categoria] = new Set();
		const uscite = stato.uscite[categoria];

		let disponibili = catalogo.filter((p) => !uscite.has(p.id));
		let rimescolato = false;

		if (!disponibili.length) {
			uscite.clear();
			disponibili = catalogo;
			rimescolato = catalogo.length > 1;
			// Se ci sono più prove, evitiamo di pescare subito la stessa appena uscita
			const ultima = stato.ultimaUscita[categoria];
			if (disponibili.length > 1 && ultima) {
				disponibili = disponibili.filter((p) => p.id !== ultima);
			}
		}

		const scelta = disponibili[Math.floor(casuale() * disponibili.length)];
		uscite.add(scelta.id);
		stato.ultimaUscita[categoria] = scelta.id;

		return {
			prova: scelta,
			indice: uscite.size,
			totale: catalogo.length,
			rimescolato
		};
	}

	/* ----------------------------------------------------------------------
	   DISEGNO SU CANVAS
	   ---------------------------------------------------------------------- */
	const fontSpicchio = (px) => `700 ${px}px Outfit, system-ui, sans-serif`;

	/** Scrive il nome della categoria lungo la bisettrice dello spicchio. */
	function disegnaTesto(ctx, spicchio, centro, raggio) {
		const testo = categoriaDi(spicchio.categoria).etichetta.toUpperCase();
		const bisettrice = spicchio.inizio + spicchio.ampiezza / 2 - Math.PI / 2; // angolo canvas
		const capovolto = Math.cos(bisettrice) < -0.001; // metà sinistra: leggibile dritto
		const xEsterno = raggio * 0.85;
		const xInterno = raggio * 0.33;
		const larghezzaMax = xEsterno - xInterno;
		const semiAmpiezza = Math.min(spicchio.ampiezza, Math.PI) / 2;
		const fontMax = raggio * 0.082;
		const fontMin = Math.max(8, raggio * 0.045);

		let fs = fontMax;
		for (; fs >= fontMin; fs -= 0.5) {
			ctx.font = fontSpicchio(fs);
			const larghezza = ctx.measureText(testo).width;
			if (larghezza > larghezzaMax) continue;
			const spessore = 2 * (xEsterno - larghezza) * Math.sin(semiAmpiezza) * 0.78;
			if (fs <= spessore) break;
		}
		ctx.font = fontSpicchio(Math.max(fontMin, fs));

		ctx.save();
		ctx.translate(centro, centro);
		ctx.rotate(bisettrice);
		let x = xEsterno;
		ctx.textAlign = 'right';
		if (capovolto) {
			ctx.rotate(Math.PI);
			x = -xEsterno;
			ctx.textAlign = 'left';
		}
		ctx.textBaseline = 'middle';
		ctx.fillStyle = '#ffffff';
		ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
		ctx.shadowBlur = fs * 0.35;
		ctx.fillText(testo, x, 0, larghezzaMax);
		ctx.restore();
	}

	/** Disegna l'intera ruota (una sola volta; poi la ruotiamo via CSS). */
	function disegnaRuota() {
		const dimensione = el.ruota.clientWidth;
		if (!dimensione) return;
		const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
		const pixel = Math.round(dimensione * dpr);
		if (el.canvas.width !== pixel) {
			el.canvas.width = pixel;
			el.canvas.height = pixel;
		}
		const ctx = el.canvas.getContext('2d');
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.clearRect(0, 0, dimensione, dimensione);

		const c = dimensione / 2;
		const R = c - 1;
		const rRuota = R * 0.9;
		const angoloCanvas = (a) => a - Math.PI / 2; // 0 = ore 12

		// Anello esterno
		ctx.beginPath();
		ctx.arc(c, c, R, 0, DUE_PI);
		ctx.fillStyle = '#15153a';
		ctx.fill();
		ctx.lineWidth = Math.max(1, R * 0.012);
		ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
		ctx.stroke();

		if (!stato.spicchi.length) {
			ctx.fillStyle = '#a6a6c6';
			ctx.font = fontSpicchio(R * 0.07);
			ctx.textAlign = 'center';
			ctx.fillText('Aggiungi spicchi', c, c - R * 0.45);
			return;
		}

		// Spicchi
		const spessoreNeon = Math.max(2, R * 0.022);
		for (const s of stato.spicchi) {
			const cat = categoriaDi(s.categoria);
			const rgb = hexInRgb(cat.colore).join(', ');
			const a0 = angoloCanvas(s.inizio);
			const a1 = angoloCanvas(s.fine);

			ctx.beginPath();
			ctx.moveTo(c, c);
			ctx.arc(c, c, rRuota, a0, a1);
			ctx.closePath();
			ctx.fillStyle = '#0e0e24';
			ctx.fill();
			const sfumatura = ctx.createRadialGradient(c, c, rRuota * 0.15, c, c, rRuota);
			sfumatura.addColorStop(0, `rgba(${rgb}, 0.1)`);
			sfumatura.addColorStop(1, `rgba(${rgb}, ${cat.intensita})`);
			ctx.fillStyle = sfumatura;
			ctx.fill();

			// Bordo neon sull'arco esterno
			ctx.beginPath();
			ctx.arc(c, c, rRuota - spessoreNeon / 2, a0, a1);
			ctx.strokeStyle = cat.colore;
			ctx.lineWidth = spessoreNeon;
			ctx.stroke();
		}

		// Separatori tra gli spicchi
		if (stato.spicchi.length > 1) {
			ctx.strokeStyle = '#0b0b1c';
			ctx.lineWidth = Math.max(2, R * 0.016);
			for (const s of stato.spicchi) {
				const a = angoloCanvas(s.inizio);
				ctx.beginPath();
				ctx.moveTo(c, c);
				ctx.lineTo(c + Math.cos(a) * rRuota, c + Math.sin(a) * rRuota);
				ctx.stroke();
			}
		}

		// Etichette delle categorie sugli spicchi
		for (const s of stato.spicchi) disegnaTesto(ctx, s, c, rRuota);

		// Lucine sull'anello esterno
		const lucine = 22;
		const rLucine = (rRuota + R) / 2;
		const rLuce = Math.max(1.5, R * 0.017);
		ctx.save();
		for (let i = 0; i < lucine; i++) {
			const a = (i / lucine) * DUE_PI;
			const colore = i % 2 ? '#ffd60a' : '#ffffff';
			ctx.beginPath();
			ctx.arc(c + Math.cos(a) * rLucine, c + Math.sin(a) * rLucine, rLuce, 0, DUE_PI);
			ctx.fillStyle = colore;
			ctx.shadowColor = colore;
			ctx.shadowBlur = rLuce * 3;
			ctx.fill();
		}
		ctx.restore();
	}

	function impostaRotazione(rot) {
		el.canvas.style.transform = `rotate(${rot}rad)`;
	}

	/* ----------------------------------------------------------------------
	   GIRO DELLA RUOTA
	   ---------------------------------------------------------------------- */
	let animazionePuntatore = null;

	/** Piccolo "colpetto" del puntatore quando passa un bordo. */
	function rimbalzoPuntatore() {
		if (riduciMovimento || !el.puntatore.animate) return;
		if (animazionePuntatore) animazionePuntatore.cancel();
		animazionePuntatore = el.puntatore.animate(
			[
				{ transform: 'rotate(0deg)' },
				{ transform: 'rotate(-16deg)', offset: 0.3 },
				{ transform: 'rotate(0deg)' }
			],
			{ duration: 160, easing: 'ease-out' }
		);
	}

	function gira() {
		if (stato.inGiro || stato.spicchi.length < CONFIG.minimoSpicchi) return;
		stato.inGiro = true;
		aggiornaStatoPulsanti();

		// 1) Estrazione uniforme di uno degli spicchi (probabilità di categoria = suoi spicchi / totale)
		const vincente = stato.spicchi[Math.floor(casuale() * stato.spicchi.length)];

		// 2) Punto d'arrivo casuale dentro lo spicchio (lontano dai bordi)
		const margine = 0.14;
		const angoloArrivo = vincente.inizio + vincente.ampiezza * (margine + casuale() * (1 - 2 * margine));

		// 3) Rotazione finale = giri completi + quanto basta per portare il punto sotto il puntatore
		const partenza = modulo(stato.rotazione, DUE_PI);
		const giri = CONFIG.giriMinimi + Math.floor(casuale() * (CONFIG.giriMassimi - CONFIG.giriMinimi + 1));
		const arrivo = partenza + giri * DUE_PI + modulo(-angoloArrivo - partenza, DUE_PI);
		const durata = riduciMovimento ? CONFIG.durataGiroRidotta : CONFIG.durataGiro + casuale() * 800;

		stato.indiceSotto = indiceSottoPuntatore(partenza);
		const t0 = performance.now();

		const passo = (ora) => {
			const t = Math.min(1, (ora - t0) / durata);
			const rot = partenza + (arrivo - partenza) * easeOutQuart(t);
			impostaRotazione(rot);

			// Tic-tac sincronizzato: suona solo quando cambia lo spicchio sotto il puntatore,
			// quindi rallenta naturalmente insieme alla ruota.
			const indice = indiceSottoPuntatore(rot);
			if (indice !== stato.indiceSotto) {
				stato.indiceSotto = indice;
				suoni.tick();
				rimbalzoPuntatore();
			}

			if (t < 1) {
				requestAnimationFrame(passo);
			} else {
				stato.rotazione = arrivo;
				setTimeout(() => {
					mostraRisultato(vincente.categoria);
					stato.inGiro = false;
					aggiornaStatoPulsanti();
				}, CONFIG.ritardoRisultato);
			}
		};
		requestAnimationFrame(passo);
	}

	/* ----------------------------------------------------------------------
	   RISULTATO + CORIANDOLI
	   ---------------------------------------------------------------------- */
	let sparaCoriandoli = null;

	function festeggia() {
		if (typeof window.confetti !== 'function') return; // CDN non disponibile: pazienza
		if (!sparaCoriandoli) {
			// Canvas dentro la modale: così i coriandoli stanno SOPRA lo sfondo scuro del <dialog>
			sparaCoriandoli = window.confetti.create(el.coriandoli, { resize: true, useWorker: false, disableForReducedMotion: true });
		}
		const colors = ['#ffd60a', '#ff2e93', '#00f5d4', '#ffffff'];
		sparaCoriandoli({ particleCount: 120, spread: 80, startVelocity: 48, origin: { x: 0.5, y: 0.6 }, colors });
		setTimeout(() => {
			sparaCoriandoli({ particleCount: 70, angle: 60, spread: 60, origin: { x: 0, y: 0.8 }, colors });
			sparaCoriandoli({ particleCount: 70, angle: 120, spread: 60, origin: { x: 1, y: 0.8 }, colors });
		}, 250);
		setTimeout(() => {
			sparaCoriandoli({ particleCount: 60, spread: 140, startVelocity: 30, origin: { x: 0.5, y: 0.3 }, colors, shapes: ['star'], scalar: 1.2 });
		}, 650);
	}

	function mostraRisultato(categoria) {
		const cat = categoriaDi(categoria);
		const estratta = pescaProva(categoria);

		applicaColoreCategoria(el.modaleRisultato, categoria);
		el.risBadge.textContent = cat.etichetta.toUpperCase();

		if (estratta.prova) {
			el.risTitolo.textContent = estratta.prova.titolo;
			el.risDescrizione.textContent = estratta.prova.descrizione || 'Nessuna descrizione: inventate voi la regola!';
		} else {
			el.risTitolo.textContent = `Nessun ${cat.etichetta.toLowerCase()} in catalogo`;
			el.risDescrizione.textContent = `Aggiungi almeno una prova nella categoria “${cat.etichetta}” dal pannello ⚙ in alto a destra.`;
		}
		mostraGiocatoriScelti(estratta.prova);

		el.modaleRisultato.showModal();
		el.modaleRisultato.querySelector('.carta').scrollTop = 0;

		const bonus = categoria === 'bonus';
		suoni.vittoria(bonus);
		if (bonus) festeggia();
	}

	/** Mostra nel pop-up a chi tocca la prova (chip con i nomi, oppure "Tutti!"). */
	function mostraGiocatoriScelti(prova) {
		if (!prova || stato.giocatori.length < CONFIG.minimoGiocatori) {
			el.risGiocatori.hidden = true;
			return;
		}
		const nomi = prova.giocatori ? scegliGiocatori(prova.giocatori) : null;
		const chip = (testo, classe) => {
			const li = document.createElement('li');
			li.textContent = testo;
			if (classe) li.className = classe;
			return li;
		};
		el.risGiocatoriElenco.replaceChildren(...(nomi ? nomi.map((n) => chip(n)) : [chip('Tutti!', 'chip-tutti')]));
		el.risGiocatori.hidden = false;
	}

	/* ----------------------------------------------------------------------
	   INTERFACCIA PRINCIPALE
	   ---------------------------------------------------------------------- */
	function aggiornaStatoPulsanti() {
		const pochiSpicchi = stato.spicchi.length < CONFIG.minimoSpicchi;
		const pochiGiocatori = stato.giocatori.length < CONFIG.minimoGiocatori;
		el.btnGira.disabled = stato.inGiro || pochiSpicchi || pochiGiocatori;
		el.btnModifica.disabled = stato.inGiro;
	}

	function aggiornaInterfaccia() {
		const totSpicchi = stato.spicchi.length;
		const totProve = stato.prove.length;
		el.canvas.setAttribute('aria-label',
			`Ruota della fortuna con ${totSpicchi} spicchi: ` +
			CHIAVI_CATEGORIE.map((k) => `${stato.spicchiPerCategoria[k] || 0} ${CATEGORIE[k].etichettaPlurale.toLowerCase()}`).join(', '));
		aggiornaStatoPulsanti();
	}

	/** Da chiamare dopo ogni modifica a spicchi o catalogo. */
	function applicaModifiche() {
		pulisciMazzi();
		salvaInStorage();
		calcolaSpicchi();
		disegnaRuota();
		aggiornaInterfaccia();
		renderPannello();
	}

	/* ----------------------------------------------------------------------
	   AVVISI (toast)
	   ---------------------------------------------------------------------- */
	let timerAvviso = null;
	let timerChiusuraAvviso = null;
	const supportaPopover = typeof el.avviso.showPopover === 'function';

	function mostraAvviso(messaggio) {
		clearTimeout(timerAvviso);
		clearTimeout(timerChiusuraAvviso);
		el.avviso.textContent = messaggio;
		if (supportaPopover) {
			// Riapriamo il popover per portarlo sopra eventuali modali aperte
			if (el.avviso.matches(':popover-open')) el.avviso.hidePopover();
			el.avviso.showPopover();
		}
		requestAnimationFrame(() => el.avviso.classList.add('visibile'));
		timerAvviso = setTimeout(() => {
			el.avviso.classList.remove('visibile');
			timerChiusuraAvviso = setTimeout(() => {
				if (supportaPopover && el.avviso.matches(':popover-open')) el.avviso.hidePopover();
			}, 300);
		}, Math.max(2400, messaggio.length * 55));
	}

	/* ----------------------------------------------------------------------
	   PANNELLO "MODIFICA PROVE"
	   ---------------------------------------------------------------------- */
	function popolaSelezioni() {
		const selCategoria = el.form.elements.categoria;
		selCategoria.replaceChildren(...CHIAVI_CATEGORIE.map((chiave) => new Option(CATEGORIE[chiave].etichetta, chiave)));
		const selGiocatori = el.form.elements.giocatori;
		const opzioni = [new Option('Tutti i giocatori', '0')];
		for (let n = 1; n <= CONFIG.massimoGiocatori; n++) opzioni.push(new Option(descriviGiocatori(n), String(n)));
		selGiocatori.replaceChildren(...opzioni);
	}

	function renderGiocatoriPannello() {
		el.titoloGiocatori.textContent = `Giocatori (${stato.giocatori.length})`;
		el.elencoGiocatori.replaceChildren(...stato.giocatori.map((nome) => {
			const li = document.createElement('li');
			li.textContent = nome;
			return li;
		}));
	}

	function renderRiepilogo() {
		const totSpicchi = totaleSpicchi();
		const categorieVuote = CHIAVI_CATEGORIE.filter(
			(k) => (stato.spicchiPerCategoria[k] || 0) > 0 && !stato.prove.some((p) => p.categoria === k)
		);

		el.riepilogo.innerHTML = '';
		const forte = document.createElement('strong');
		forte.append(
			`${totSpicchi} spicchi sulla ruota`,
			document.createElement('br'),
			`${stato.prove.length} prove nel catalogo`
		);
		el.riepilogo.append(forte);

		if (categorieVuote.length) {
			const avv = document.createElement('span');
			avv.className = 'attenzione';
			const nomi = categorieVuote.map((k) => CATEGORIE[k].etichetta).join(', ');
			avv.textContent = `Attenzione: nessuna prova nel catalogo per ${nomi}.`;
			el.riepilogo.append(avv);
		}
	}

	function renderComposizione() {
		const tot = totaleSpicchi();
		const righe = CHIAVI_CATEGORIE.map((chiave) => {
			const cat = CATEGORIE[chiave];
			const n = stato.spicchiPerCategoria[chiave] || 0;
			const proveCat = stato.prove.filter((p) => p.categoria === chiave).length;
			const perc = tot ? Math.round((n / tot) * 100) : 0;

			const li = document.createElement('li');
			applicaColoreCategoria(li, chiave);

			const nome = document.createElement('div');
			nome.className = 'composizione-nome';
			nome.textContent = cat.etichettaPlurale;
			const dettaglio = document.createElement('small');
			dettaglio.textContent = `${perc}% · ${proveCat} ${proveCat === 1 ? 'prova' : 'prove'} nel catalogo`;
			nome.append(dettaglio);

			const stepper = document.createElement('div');
			stepper.className = 'stepper';

			const btnMeno = document.createElement('button');
			btnMeno.type = 'button';
			btnMeno.textContent = '−';
			btnMeno.dataset.cat = chiave;
			btnMeno.dataset.delta = '-1';
			btnMeno.setAttribute('aria-label', `Rimuovi uno spicchio ${cat.etichetta}`);
			btnMeno.disabled = n <= 0 || tot <= CONFIG.minimoSpicchi;

			const val = document.createElement('output');
			val.textContent = String(n);

			const btnPiu = document.createElement('button');
			btnPiu.type = 'button';
			btnPiu.textContent = '+';
			btnPiu.dataset.cat = chiave;
			btnPiu.dataset.delta = '1';
			btnPiu.setAttribute('aria-label', `Aggiungi uno spicchio ${cat.etichetta}`);
			btnPiu.disabled = n >= CONFIG.massimoSpicchiPerCat;

			stepper.append(btnMeno, val, btnPiu);
			li.append(nome, stepper);
			return li;
		});
		el.composizione.replaceChildren(...righe);
	}

	function renderElenco() {
		const idInModifica = el.form.hidden ? null : el.form.elements.id.value;
		const elementi = stato.prove.map((prova) => {
			const frammento = el.tplProva.content.cloneNode(true);
			const li = frammento.querySelector('li');
			const cat = categoriaDi(prova.categoria);
			li.dataset.id = prova.id;
			applicaColoreCategoria(li, prova.categoria);
			if (prova.id === idInModifica) li.classList.add('in-modifica');
			li.querySelector('.badge').textContent = cat.etichetta;
			li.querySelector('.prova-giocatori').textContent = `👥 ${descriviGiocatori(prova.giocatori)}`;
			li.querySelector('.prova-titolo').textContent = prova.titolo;
			const descr = li.querySelector('.prova-descrizione');
			descr.textContent = prova.descrizione || 'Nessuna descrizione';
			li.querySelector('[data-azione="modifica"]').setAttribute('aria-label', `Modifica “${prova.titolo}”`);
			li.querySelector('[data-azione="elimina"]').setAttribute('aria-label', `Elimina “${prova.titolo}”`);
			return li;
		});
		el.elenco.replaceChildren(...elementi);
	}

	function renderPannello() {
		renderRiepilogo();
		renderGiocatoriPannello();
		renderComposizione();
		renderElenco();
	}

	function cambiaSpicchi(categoria, delta) {
		const attuale = stato.spicchiPerCategoria[categoria] || 0;
		const prossimo = attuale + delta;
		if (prossimo < 0 || prossimo > CONFIG.massimoSpicchiPerCat) return;
		if (delta < 0 && totaleSpicchi() <= CONFIG.minimoSpicchi) {
			mostraAvviso(`Servono almeno ${CONFIG.minimoSpicchi} spicchi sulla ruota.`);
			return;
		}
		stato.spicchiPerCategoria[categoria] = prossimo;
		applicaModifiche();
	}

	function apriModifica() {
		if (stato.inGiro) return;
		nascondiForm();
		renderPannello();
		el.modaleModifica.showModal();
		el.modaleModifica.querySelector('.pannello-corpo').scrollTop = 0;
	}

	function mostraForm(prova = null) {
		el.form.reset();
		const campi = el.form.elements;
		if (prova) {
			el.titoloForm.textContent = 'Modifica prova';
			campi.id.value = prova.id;
			campi.titolo.value = prova.titolo;
			campi.descrizione.value = prova.descrizione;
			campi.categoria.value = prova.categoria;
			campi.giocatori.value = String(prova.giocatori);
		} else {
			el.titoloForm.textContent = 'Nuova prova';
			campi.id.value = '';
			campi.categoria.value = CATEGORIA_RIPIEGO;
			campi.giocatori.value = '0';
		}
		el.form.hidden = false;
		el.btnNuova.hidden = true;
		renderElenco();
		el.form.scrollIntoView({ block: 'start', behavior: riduciMovimento ? 'auto' : 'smooth' });
		campi.titolo.focus({ preventScroll: true });
	}

	function nascondiForm() {
		el.form.hidden = true;
		el.btnNuova.hidden = false;
		el.form.reset();
		el.form.elements.id.value = '';
		el.elenco.querySelectorAll('.in-modifica').forEach((li) => li.classList.remove('in-modifica'));
	}

	function salvaForm(evento) {
		evento.preventDefault();
		const campi = el.form.elements;
		const titolo = campi.titolo.value.trim();
		if (!titolo) {
			campi.titolo.focus();
			mostraAvviso('Scrivi almeno un titolo per la prova.');
			return;
		}
		const dati = {
			titolo,
			descrizione: campi.descrizione.value.trim(),
			categoria: campi.categoria.value,
			giocatori: normalizzaNumeroGiocatori(campi.giocatori.value)
		};
		const id = campi.id.value;
		const esistente = id && stato.prove.find((p) => p.id === id);
		if (esistente) {
			Object.assign(esistente, dati);
			mostraAvviso(`“${titolo}” aggiornata ✓`);
		} else {
			stato.prove.push({ id: generaId(), ...dati });
			mostraAvviso(`“${titolo}” aggiunta al catalogo ✓`);
		}
		nascondiForm();
		applicaModifiche();
	}

	function eliminaProva(id) {
		const prova = stato.prove.find((p) => p.id === id);
		if (!prova) return;
		if (!window.confirm(`Eliminare la prova “${prova.titolo}” dal catalogo?`)) return;
		stato.prove = stato.prove.filter((p) => p.id !== id);
		if (el.form.elements.id.value === id) nascondiForm();
		applicaModifiche();
		mostraAvviso(`“${prova.titolo}” eliminata.`);
	}

	async function ripristinaPredefiniti() {
		if (!window.confirm('Ripristinare spicchi e prove predefinite? Tutte le modifiche fatte su questo dispositivo andranno perse.')) return;
		try {
			const dati = await caricaPredefiniti();
			try { localStorage.removeItem(CONFIG.chiaveStorage); } catch { /* ignorato */ }
			stato.spicchiPerCategoria = dati.spicchi;
			stato.prove = dati.prove;
			stato.uscite = {};
			stato.ultimaUscita = {};
			nascondiForm();
			calcolaSpicchi();
			disegnaRuota();
			aggiornaInterfaccia();
			renderPannello();
			mostraAvviso('Impostazioni predefinite ripristinate ✓');
		} catch (errore) {
			console.warn(errore);
			mostraAvviso('Non riesco a leggere prove.json: i dati attuali restano invariati.');
		}
	}

	/* ----------------------------------------------------------------------
	   MODALE GIOCATORI (obbligatorio al primo avvio)
	   ---------------------------------------------------------------------- */
	let giocatoriObbligatorio = false;

	function creaRigaGiocatore(nome = '') {
		const li = document.createElement('li');
		const input = document.createElement('input');
		input.type = 'text';
		input.value = nome;
		input.maxLength = CONFIG.lunghezzaMaxNome;
		input.autocomplete = 'off';
		input.spellcheck = false;
		input.setAttribute('autocapitalize', 'words');
		const rimuovi = document.createElement('button');
		rimuovi.type = 'button';
		rimuovi.className = 'gio-rimuovi';
		rimuovi.dataset.azione = 'rimuovi';
		rimuovi.textContent = '×';
		li.append(input, rimuovi);
		return li;
	}

	/** Aggiorna segnaposto, etichette e limiti min/max dopo ogni aggiunta/rimozione. */
	function aggiornaRigheGiocatori() {
		const righe = [...el.gioElenco.children];
		righe.forEach((li, i) => {
			const input = li.querySelector('input');
			input.placeholder = `Giocatore ${i + 1}`;
			input.setAttribute('aria-label', `Nome giocatore ${i + 1}`);
			const rimuovi = li.querySelector('button');
			rimuovi.disabled = righe.length <= CONFIG.minimoGiocatori;
			rimuovi.setAttribute('aria-label', `Rimuovi giocatore ${i + 1}`);
		});
		const pieno = righe.length >= CONFIG.massimoGiocatori;
		el.btnGioAggiungi.disabled = pieno;
		el.btnGioAggiungi.textContent = pieno ? `Massimo ${CONFIG.massimoGiocatori} giocatori` : '+ Aggiungi giocatore';
		el.gioNota.textContent = `${righe.length} giocatori · da ${CONFIG.minimoGiocatori} a ${CONFIG.massimoGiocatori}`;
	}

	/**
	 * Apre il pop-up giocatori.
	 * obbligatorio = true: primo avvio, non si può chiudere senza salvare.
	 * obbligatorio = false: modifica dal pannello, con i nomi attuali e "Annulla".
	 */
	function apriGiocatori(obbligatorio) {
		giocatoriObbligatorio = obbligatorio;
		const righe = stato.giocatori.map((n) => creaRigaGiocatore(n));
		while (righe.length < CONFIG.minimoGiocatori) righe.push(creaRigaGiocatore());
		el.gioElenco.replaceChildren(...righe);
		el.gioErrore.textContent = '';
		el.btnGioAnnulla.hidden = obbligatorio;
		aggiornaRigheGiocatori();
		if (!el.modaleGiocatori.open) el.modaleGiocatori.showModal();
		el.modaleGiocatori.querySelector('.carta').scrollTop = 0;
		if (obbligatorio) {
			const primoVuoto = [...el.gioElenco.querySelectorAll('input')].find((i) => !i.value);
			if (primoVuoto) primoVuoto.focus();
		}
	}

	function aggiungiRigaGiocatore() {
		if (el.gioElenco.children.length >= CONFIG.massimoGiocatori) return;
		const li = creaRigaGiocatore();
		el.gioElenco.append(li);
		aggiornaRigheGiocatori();
		li.querySelector('input').focus();
	}

	function erroreGiocatori(messaggio, input) {
		el.gioErrore.textContent = messaggio;
		if (input) {
			input.setAttribute('aria-invalid', 'true');
			input.focus();
		}
	}

	function salvaGiocatoriForm(evento) {
		evento.preventDefault();
		const inputs = [...el.gioElenco.querySelectorAll('input')];
		inputs.forEach((i) => i.removeAttribute('aria-invalid'));
		const nomi = inputs.map((i) => i.value.trim().replace(/\s+/g, ' '));

		const vuoto = inputs.find((_, k) => !nomi[k]);
		if (vuoto) return erroreGiocatori('Scrivi un nome in ogni campo (oppure rimuovi quelli vuoti).', vuoto);

		const visti = new Set();
		for (let k = 0; k < nomi.length; k++) {
			const chiave = nomi[k].toLocaleLowerCase('it');
			if (visti.has(chiave)) return erroreGiocatori(`Il nome “${nomi[k]}” è ripetuto: usa nomi diversi.`, inputs[k]);
			visti.add(chiave);
		}
		if (nomi.length < CONFIG.minimoGiocatori || nomi.length > CONFIG.massimoGiocatori) {
			return erroreGiocatori(`Servono da ${CONFIG.minimoGiocatori} a ${CONFIG.massimoGiocatori} giocatori.`);
		}

		stato.giocatori = nomi;
		stato.giaScelti = new Set([...stato.giaScelti].filter((n) => nomi.includes(n)));
		salvaGiocatori();
		giocatoriObbligatorio = false;
		el.modaleGiocatori.close();
		aggiornaStatoPulsanti();
		renderGiocatoriPannello();
		mostraAvviso(`${nomi.length} giocatori pronti ✓`);
	}

	/* ----------------------------------------------------------------------
	   EVENTI
	   ---------------------------------------------------------------------- */
	function collegaEventi() {
		// Sblocco dell'audio al primo gesto (necessario su iOS/Android).
		// Restano attivi perché iOS può "sospendere" il contesto audio in seguito.
		['pointerdown', 'touchend', 'keydown'].forEach((tipo) =>
			document.addEventListener(tipo, () => suoni.sblocca(), { capture: true, passive: true }));

		// Clic sonoro su qualsiasi pulsante. Fase di "capture": suona PRIMA dell'azione
		// (es. prima che "Gira" venga disabilitato). Il pulsante audio gestisce il suo suono da sé.
		document.addEventListener('click', (e) => {
			const pulsante = e.target.closest('button');
			if (pulsante && !pulsante.disabled && pulsante !== el.btnAudio) suoni.click();
		}, true);

		el.btnGira.addEventListener('click', gira);
		el.btnAudio.addEventListener('click', alternaAudio);
		el.btnModifica.addEventListener('click', apriModifica);

		// Modale risultato
		el.modaleRisultato.addEventListener('close', () => {
			if (sparaCoriandoli) sparaCoriandoli.reset();
			if (!el.btnGira.disabled) el.btnGira.focus({ preventScroll: true });
		});

		// Pannello modifica
		el.btnChiudiModifica.addEventListener('click', () => el.modaleModifica.close());
		el.modaleModifica.addEventListener('click', (e) => {
			if (e.target === el.modaleModifica) el.modaleModifica.close(); // tocco sullo sfondo
		});
		el.modaleModifica.addEventListener('close', nascondiForm);

		el.composizione.addEventListener('click', (e) => {
			const btn = e.target.closest('button[data-cat]');
			if (!btn || btn.disabled) return;
			cambiaSpicchi(btn.dataset.cat, Number(btn.dataset.delta));
		});

		el.btnNuova.addEventListener('click', () => mostraForm());
		el.btnAnnulla.addEventListener('click', () => { nascondiForm(); renderElenco(); });
		el.form.addEventListener('submit', salvaForm);
		el.elenco.addEventListener('click', (e) => {
			const pulsante = e.target.closest('[data-azione]');
			if (!pulsante) return;
			const id = pulsante.closest('li').dataset.id;
			if (pulsante.dataset.azione === 'modifica') {
				mostraForm(stato.prove.find((p) => p.id === id));
			} else if (pulsante.dataset.azione === 'elimina') {
				eliminaProva(id);
			}
		});
		el.btnRipristina.addEventListener('click', ripristinaPredefiniti);

		// Modale giocatori
		el.btnCambiaGiocatori.addEventListener('click', () => apriGiocatori(false));
		el.btnGioAggiungi.addEventListener('click', aggiungiRigaGiocatore);
		el.btnGioAnnulla.addEventListener('click', () => el.modaleGiocatori.close());
		el.formGiocatori.addEventListener('submit', salvaGiocatoriForm);
		el.gioElenco.addEventListener('click', (e) => {
			const btn = e.target.closest('[data-azione="rimuovi"]');
			if (!btn || btn.disabled || el.gioElenco.children.length <= CONFIG.minimoGiocatori) return;
			btn.closest('li').remove();
			aggiornaRigheGiocatori();
		});
		el.gioElenco.addEventListener('input', (e) => {
			e.target.removeAttribute('aria-invalid');
			el.gioErrore.textContent = '';
		});
		// Al primo avvio il pop-up non si può chiudere con Esc...
		el.modaleGiocatori.addEventListener('cancel', (e) => {
			if (giocatoriObbligatorio) e.preventDefault();
		});
		// ...e se il browser lo chiude comunque, lo riapriamo finché non ci sono giocatori validi
		el.modaleGiocatori.addEventListener('close', () => {
			if (stato.giocatori.length < CONFIG.minimoGiocatori) {
				requestAnimationFrame(() => apriGiocatori(true));
			}
		});

		// Ridisegno quando cambia la dimensione della ruota (rotazione schermo, ecc.)
		let richiesta = 0;
		const ridisegna = () => {
			cancelAnimationFrame(richiesta);
			richiesta = requestAnimationFrame(disegnaRuota);
		};
		if ('ResizeObserver' in window) new ResizeObserver(ridisegna).observe(el.ruota);
		else window.addEventListener('resize', ridisegna);
	}

	/* ----------------------------------------------------------------------
	   AVVIO
	   ---------------------------------------------------------------------- */
	/** Anno del Capodanno in arrivo (da luglio in poi si festeggia l'anno successivo). */
	function impostaAnno() {
		const oggi = new Date();
		el.anno.textContent = String(oggi.getMonth() >= 6 ? oggi.getFullYear() + 1 : oggi.getFullYear());
	}

	/** Aspetta il font Outfit (max 1,5 s) per non disegnare i testi col font di sistema. */
	async function attendiFont() {
		if (!document.fonts || !document.fonts.load) return;
		try {
			await Promise.race([
				document.fonts.load(fontSpicchio(20)),
				new Promise((risolvi) => setTimeout(risolvi, 1500))
			]);
		} catch { /* useremo il font di ripiego */ }
	}

	async function avvia() {
		impostaAnno();
		aggiornaPulsanteAudio();
		popolaSelezioni();
		collegaEventi();
		leggiGiocatori();
		await Promise.all([inizializzaDati(), attendiFont()]);
		calcolaSpicchi();
		disegnaRuota();
		aggiornaInterfaccia();
		// Primo avvio (o elenco non valido): chiediamo i giocatori prima di giocare
		if (stato.giocatori.length < CONFIG.minimoGiocatori) apriGiocatori(true);
		// Se il font arriva in ritardo, ridisegniamo con quello giusto
		if (document.fonts && document.fonts.ready) document.fonts.ready.then(disegnaRuota);
	}

	avvia();
})();
