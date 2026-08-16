import SearchPage from "../pages/SearchPage.vue";
import FavoritesPage from "../pages/FavoritesPage.vue";
import SettingsPage from "../pages/SettingsPage.vue";
import PrivacyPolicyPage from "../pages/PrivacyPolicyPage.vue";
import WordPage from "../pages/WordPage.vue";
import GrammarIndexPage from "../pages/grammar/GrammarIndexPage.vue";
import NounGenderPage from "../pages/grammar/NounGenderPage.vue";
import AdjectiveDeclensionPage from "../pages/grammar/AdjectiveDeclensionPage.vue";
import DeterminersPage from "../pages/grammar/DeterminersPage.vue";
import CasesPage from "../pages/grammar/CasesPage.vue";
import ModalVerbsPage from "../pages/grammar/ModalVerbsPage.vue";
import ReflexivePage from "../pages/grammar/ReflexivePage.vue";
import OscillatingVerbsPage from "../pages/grammar/OscillatingVerbsPage.vue";
import ConnectorsPage from "../pages/grammar/ConnectorsPage.vue";
import TensesPage from "../pages/grammar/TensesPage.vue";
import KonjunktivPage from "../pages/grammar/KonjunktivPage.vue";
import ProadverbPage from "../pages/grammar/ProadverbPage.vue";
import PurposeClausesPage from "../pages/grammar/PurposeClausesPage.vue";
import VerbPrepositionsPage from "../pages/grammar/VerbPrepositionsPage.vue";

interface Route {
  path: string;
  component: unknown;
}

const routes: Route[] = [
  // Tab routes
  {
    path: "/",
    component: SearchPage,
  },
  {
    path: "/search/:query/",
    component: SearchPage,
  },
  {
    path: "/favorites/",
    component: FavoritesPage,
  },
  {
    path: "/settings/",
    component: SettingsPage,
  },
  {
    path: "/privacy/",
    component: PrivacyPolicyPage,
  },
  // Word detail (pushed onto search tab's navigation stack)
  {
    path: "/word/:pos/:file/",
    component: WordPage,
  },
  // Grammar reference pages
  {
    path: "/grammar/",
    component: GrammarIndexPage,
  },
  {
    path: "/grammar/noun-gender/",
    component: NounGenderPage,
  },
  {
    path: "/grammar/adjective-declension/",
    component: AdjectiveDeclensionPage,
  },
  {
    path: "/grammar/determiners/",
    component: DeterminersPage,
  },
  {
    path: "/grammar/cases/",
    component: CasesPage,
  },
  {
    path: "/grammar/modal-verbs/",
    component: ModalVerbsPage,
  },
  {
    path: "/grammar/reflexive/",
    component: ReflexivePage,
  },
  {
    path: "/grammar/oscillating-verbs/",
    component: OscillatingVerbsPage,
  },
  {
    path: "/grammar/connectors/",
    component: ConnectorsPage,
  },
  {
    path: "/grammar/tenses/",
    component: TensesPage,
  },
  {
    path: "/grammar/konjunktiv/",
    component: KonjunktivPage,
  },
  {
    path: "/grammar/proadverb/",
    component: ProadverbPage,
  },
  {
    path: "/grammar/purpose-clauses/",
    component: PurposeClausesPage,
  },
  {
    path: "/grammar/verb-prepositions/",
    component: VerbPrepositionsPage,
  },
];

export default routes;
