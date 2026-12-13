import {
  doc,
  increment,
  onSnapshot,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';

const VISITS_PATH = 'site_stats/visits';
const SESSION_KEY = 'geo_territorial_visit_counted_v1';

let sessionIncrementTriggered = false;

/**
 * Incrementa de forma atómica el marcador global de visitas en Firestore (+1 por sesión)
 * y mantiene una suscripción en tiempo real al conteo acumulado.
 */
export function registerAndSubscribeVisits(
  onCountChange: (count: number) => void
): () => void {
  let disposed = false;
  const safeNotify = (value: number) => {
    if (!disposed) {
      onCountChange(value);
    }
  };

  let unsubscribe: () => void = () => {};
  const visitsRef = doc(db, 'site_stats', 'visits');

  // 1. Suscripción en tiempo real al documento singleton /site_stats/visits
  try {
    unsubscribe = onSnapshot(
      visitsRef,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          if (typeof data?.count === 'number' && Number.isInteger(data.count) && data.count >= 0) {
            safeNotify(data.count);
          }
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, VISITS_PATH);
        } catch {
          // Error ya registrado con contexto completo por handleFirestoreError
        }
      }
    );
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.GET, VISITS_PATH);
    } catch {
      // Ignorar fallo de suscripción para no bloquear la herramienta
    }
  }

  // 2. Registrar la visita una sola vez por sesión de navegador (evita doble conteo en StrictMode)
  let alreadyCounted = sessionIncrementTriggered;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage.getItem(SESSION_KEY) === '1') {
      alreadyCounted = true;
    }
  } catch {
    // sessionStorage puede no estar disponible en iframes restringidos
  }

  if (!alreadyCounted) {
    sessionIncrementTriggered = true;

    (async () => {
      try {
        const nextCount = await runTransaction(db, async (transaction) => {
          const snap = await transaction.get(visitsRef);
          if (!snap.exists()) {
            transaction.set(visitsRef, {
              count: 1,
              updatedAt: serverTimestamp(),
            });
            return 1;
          }

          const current = typeof snap.data()?.count === 'number' ? snap.data().count : 0;
          transaction.update(visitsRef, {
            count: increment(1),
            updatedAt: serverTimestamp(),
          });
          return current + 1;
        });

        safeNotify(nextCount);
        try {
          if (typeof window !== 'undefined') {
            window.sessionStorage.setItem(SESSION_KEY, '1');
          }
        } catch {
          // ignorar restricción de sessionStorage
        }
      } catch (error) {
        sessionIncrementTriggered = false;
        try {
          handleFirestoreError(error, OperationType.WRITE, VISITS_PATH);
        } catch {
          // Error ya registrado con contexto estructurado
        }
      }
    })();
  }

  return () => {
    disposed = true;
    try {
      unsubscribe();
    } catch {
      // ignorar error al desuscribir
    }
  };
}
