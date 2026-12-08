console.log("script.js підключено");
const wishArray = [
  { title: "Блиск для губ", price: 400, priority: "високий" },
  { title: "Книга", price: 500, priority: "середній" },
  { title: "Цукерки", price: 100, priority: "низький" },
];

const listContainer = document.querySelector("#wishlist");
const totalPrice = document.querySelector("#total-price");
const reloadBtn = document.querySelector("#reload-btn");

// Посилання на публічний API
const API_URL = "https://jsonplaceholder.typicode.com/todos?userId=2";

const STORAGE_KEY = "wishlistItems";
const DB_NAME = "WishlistDB";
const DB_VERSION = 1;
const STORE_NAME = "wishes";
const MIGRATION_FLAG = "wishlistMigratedToIDB";

// Ключ для збереження накопиченої суми в localStorage
const SAVINGS_STORAGE_KEY = "wishlistSavedAmount";
// Зчитує початкову накопичену суму з localStorage
const rawSaved = localStorage.getItem(SAVINGS_STORAGE_KEY);
const initialSaved =
  rawSaved !== null && Number(rawSaved) >= 0 ? Number(rawSaved) : 0;

// Таблиця маршрутів клієнтського роутера
const routes = [
  { path: "/", view: getAllWishesView },
  { path: "/purchased", view: getPurchasedWishesView },
  { path: "/wishes/:id", view: getWishDetailView },
];

function getAllWishesView(wishes) {
  return wishes;
}

function getPurchasedWishesView(wishes) {
  return wishes.filter((wish) => Boolean(wish.purchased));
}

function getWishDetailView(wishes, id) {
  return wishes.find((wish) => String(wish.id) === String(id)) || null;
}

function normalizePath(path) {
  if (!path || path === "/index.html") {
    return "/";
  }
  return path;
}

function matchRoute(path) {
  const pathParts = path.split("/").filter(Boolean);

  for (const route of routes) {
    const routeParts = route.path.split("/").filter(Boolean);

    if (routeParts.length !== pathParts.length) continue;
    const params = {};
    const isMatch = routeParts.every((part, i) => {
      if (part.startsWith(":")) {
        const paramName = part.slice(1);
        params[paramName] = pathParts[i];
        return true;
      }
      return part === pathParts[i];
    });

    if (isMatch) {
      return { view: route.view, params };
    }
  }
  return null;
}

const WishItem = {
  props: [
    "id",
    "title",
    "price",
    "priority",
    "url",
    "purchased",
    "savedAmount",
  ],
  emits: ["toggle", "delete"],
  computed: {
    // Обчислює відсоток накопичення на товар з його ціни,
    //  статусу та накопиченої суми
    progressPercent() {
      if (this.purchased) return 100;
      const priceNum = Number(this.price);
      const savedNum = Number(this.savedAmount);
      if (!priceNum || priceNum <= 0 || !savedNum || savedNum <= 0) return 0;
      return Math.min(
        100,
        Math.max(0, Math.round((savedNum / priceNum) * 100)),
      );
    },
  },
  template: `
    <article
      class="card"
      :class="{ purchased: purchased, 'priority-high': priority === 'високий' }"
    >
      <h3 class="cardName">{{ title }}</h3>
      <p class="cardDetailLink">
        <a :href="'/wishes/' + id" data-link>Деталі бажання</a>
      </p>
      <p class="cardPrice">{{ price }} грн</p>
      <p class="cardPriority">Пріоритет: {{ priority }}</p>
      <p v-if="url" class="cardUrl">
        <a :href="url" target="_blank" rel="noopener noreferrer">Переглянути товар</a>
      </p>

      <div class="progress-wrapper">
        <div class="progress-info">
          <span>Накопичено:</span>
          <span>{{ progressPercent }}%</span>
        </div>
        <div class="progress-bar">
          <div
            class="progress-bar__fill"
            :class="{ 'progress-bar__fill--complete': progressPercent === 100 }"
            :style="{ width: progressPercent + '%' }"
          ></div>
        </div>
      </div>

      <label class="cardCheckbox">
        <input
          type="checkbox"
          :checked="purchased"
          @change="$emit('toggle', id)"
        />
        Придбано
      </label>

      <button type="button" class="buttonDelete" @click="$emit('delete', id)">
        Видалити
      </button>
    </article>
  `,
};
Vue.createApp({
  components: { WishItem },

  data() {
    return {
      wishes: [],
      isLoading: false,
      errorMessage: "",
      newTitle: "",
      newPrice: "",
      newPriority: "низький",
      newUrl: "",
      savedAmount: initialSaved,
      currentPath: normalizePath(window.location.pathname),
    };
  },
  watch: {
    // Зберігає оновлену накопичену суму в localStorage
    // при її зміні користувачем
    savedAmount(newVal) {
      const safeValue =
        newVal === "" || Number(newVal) < 0 ? 0 : Number(newVal);
      localStorage.setItem(SAVINGS_STORAGE_KEY, String(safeValue));
    },
  },

  methods: {
    navigate(path) {
      const targetPath = normalizePath(path);
      if (
        this.currentPath === targetPath &&
        window.location.pathname === targetPath
      ) {
        return;
      }
      history.pushState(null, "", targetPath);
      this.currentPath = targetPath;
    },

    // Позначення «куплено»
    async toggleWish(id) {
      const wish = this.wishes.find((item) => item.id === id);
      if (!wish) return;

      const updatedWish = {
        ...wish,
        purchased: !wish.purchased,
      };

      await putWish(updatedWish);
      this.wishes = await getAllWishes();
    },

    // Додавання нового бажання в IndexedDB та оновлення списку
    async addWish() {
      if (!this.newTitle || this.newPrice === "" || this.newPrice < 0) return;

      const newWish = {
        id: Date.now(),
        title: this.newTitle,
        price: Number(this.newPrice),
        priority: this.newPriority,
        url: this.newUrl,
        purchased: false,
      };

      await putWish(newWish);
      this.wishes = await getAllWishes();

      this.newTitle = "";
      this.newPrice = "";
      this.newPriority = "низький";
      this.newUrl = "";
    },

    // Видалення бажання зі списку та з IndexedDB
    async deleteWish(id) {
      await deleteWishFromDB(id);
      this.wishes = await getAllWishes();
    },

    async fetchWishes() {
      this.isLoading = true;
      this.errorMessage = "";
      try {
        const response = await fetch(API_URL);
        if (!response.ok) {
          throw new Error(`Сервер відповів кодом ${response.status}`);
        }
        const data = await response.json();

        for (const item of data) {
          await putWish({
            id: item.id,
            title: item.title,
            purchased: item.completed,
            price: 100,
            priority: "низький",
            url: "",
          });
        }
        this.wishes = await getAllWishes();
      } catch (error) {
        console.error("Деталі помилки:", error);
        this.errorMessage = "Список бажань недоступний офлайн";
      } finally {
        this.isLoading = false;
      }
    },
  },

  computed: {
    isDetailRoute() {
      return Boolean(
        this.matchedRoute && this.matchedRoute.view === getWishDetailView,
      );
    },

    isNotFoundRoute() {
      return !this.matchedRoute;
    },

    totalSum() {
      return this.wishes.reduce((sum, wish) => sum + wish.price, 0);
    },
    matchedRoute() {
      return matchRoute(this.currentPath);
    },

    visibleWishes() {
      if (!this.matchedRoute) return [];
      if (this.matchedRoute.view === getAllWishesView) {
        return getAllWishesView(this.wishes);
      }
      if (this.matchedRoute.view === getPurchasedWishesView) {
        return getPurchasedWishesView(this.wishes);
      }
      return [];
    },

    selectedWish() {
      if (!this.matchedRoute || this.matchedRoute.view !== getWishDetailView) {
        return null;
      }
      return getWishDetailView(this.wishes, this.matchedRoute.params.id);
    },
  },

  async mounted() {
    this.isLoading = true;
    this.errorMessage = "";
    try {
      await migrateFromLocalStorage();
      let items = await getAllWishes();

      // Якщо база ще порожня (перший запуск), додаємо початкові записи
      if (items.length === 0) {
        const defaults = [];
        for (const item of defaults) {
          await putWish(item);
        }
        items = await getAllWishes();
      }

      this.wishes = items;
    } catch (error) {
      console.error("Помилка завантаження з IndexedDB:", error);
      this.errorMessage =
        "Не вдалося завантажити список бажань із локальної бази";
    } finally {
      this.isLoading = false;
    }

    const vm = this;
    document.addEventListener("click", (event) => {
      const link = event.target.closest("a[data-link]");
      if (!link) return;

      const href = link.getAttribute("href");
      if (!href || !href.startsWith("/")) return;

      event.preventDefault();
      vm.navigate(href);
    });

    window.addEventListener("popstate", () => {
      vm.currentPath = normalizePath(window.location.pathname);
    });
  },
}).mount("#app");

function saveToLocalStorage(items) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

function loadFromLocalStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (error) {
    console.error("Пошкоджені дані в localStorage:", error);
    return [];
  }
}

// Відкриває базу даних IndexedDB та створює
// сховище об'єктів при першому створенні або оновленні версії
function openDB() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("IndexedDB не доступна"));
      return;
    }

    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Отримати всі бажання з бд (транзакція readonly)
async function getAllWishes() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const request = tx.objectStore(STORE_NAME).getAll();

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
// Додати або оновити бажання
//за id (транзакція readwrite)
async function putWish(wish) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).put(wish);

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Виконує одноразове перенесення даних із localStorage у
// IndexedDB та встановлює прапорець міграції
async function migrateFromLocalStorage() {
  if (localStorage.getItem(MIGRATION_FLAG) === "true") {
    return;
  }

  const existingWishes = await getAllWishes();
  const legacyWishes = loadFromLocalStorage();

  if (
    existingWishes.length === 0 &&
    Array.isArray(legacyWishes) &&
    legacyWishes.length > 0
  ) {
    for (const wish of legacyWishes) {
      await putWish({
        id: wish.id,
        title: wish.title,
        price: Number(wish.price) || 0,
        priority: wish.priority || "низький",
        url: wish.url || "",
        purchased: Boolean(wish.purchased),
      });
    }
  }

  localStorage.setItem(MIGRATION_FLAG, "true");
}
// Видалити бажання за його id (транзакція readwrite)
async function deleteWishFromDB(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    tx.objectStore(STORE_NAME).delete(id);

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* Функцію рендеру замінено компонентом. Також випадаючий список
пріоритетностей 

//функція рендеру сторінки
function renderWishlist(array) {

//видаляє статичні картки-заглушки
const staticCards = document.querySelectorAll(".card");
staticCards.forEach((card) => card.remove());
  for (const wish of array) {

  //вивід назви бажання у консоль для перевірки роботи циклу
    console.log(wish.title);

//для кожного бажання створюємо елемент article, додаємо до класу card
    const card = document.createElement("article");
    card.classList.add("card");
    if (wish.completed) {
      card.classList.add("purchased");
    }
    // створюємо тег заголовка h3 для назви бажання,
    //записуємо назву бажання з масиву, додаємо до класу cardName(для css)
    const titleElement = document.createElement("h3");
    titleElement.textContent = wish.title;
    titleElement.classList.add("cardName");

    // створюємо тег тексту для ціни бажання,
    //записуємо ціну бажання з масиву, додаємо до класу cardPrice(для css)

    const priceElement = document.createElement("p");
    priceElement.textContent = `${wish.price} грн`;
    priceElement.classList.add("cardPrice");

    // Створюємо select для пріоритету
    const prioritySelect = document.createElement("select");
    prioritySelect.classList.add("priority-select");

    const priorities = ["низький", "середній", "високий"];
    for (const p of priorities) {
      const option = document.createElement("option");
      option.value = p;
      option.textContent = p;
      if (p === wish.priority) {
        option.selected = true;
      }
      prioritySelect.append(option);
    }

    //вкладаємо теги ціни, назви і пріоритетності у картку
    card.append(titleElement, priceElement, prioritySelect);

     //створюємо атрибут картки "приорітетність"
    card.dataset.priority = wish.priority;
    if (wish.priority === "високий") {
    card.classList.add("priority-high");
    }
    //додаємо картку в контейнер
    listContainer.append(card);
  }
  //розрахунок та виведення підсумкової суми
  const totalSum = calculateTotal(array);
  totalPrice.textContent = `Підсумкова сума: ${totalSum} грн`;
}
renderWishlist(wishArray);

//Асинхронна функція для завантаження списку завдань із публічного API,
//що використовує ендпоінт: https://jsonplaceholder.typicode.com/todos?userId=2
async function loadData() {
  listContainer.innerHTML = '<div class="spinner"></div>';
  try {
    const response = await fetch(API_URL);
    if(!response.ok) {
    throw new Error(`Сервер відповів кодом ${response.status}`);
    }
    const data = await response.json();
    console.log(data);
    const adaptedWishes = data.map(item => ({
    title: item.title,  
    completed: item.completed,
    price: 100,
    priority: "низький"
    }));
    // Передаємо дані у функцію рендеру списку
    renderWishlist(adaptedWishes);
  }
  catch (error) {
    console.error("Деталі помилки:", error);
    listContainer.innerHTML = '<p class="error-message">Список бажань недоступний офлайн</p>';
  }
  finally {
  listContainer.querySelector('.spinner')?.remove();
  }
}
loadData();

if (reloadBtn) {
  reloadBtn.addEventListener('click', () => {
    loadData();
  });
}


// Обробник події change через делегування для 
// зміни пріоритету вже доданого елемента
listContainer.addEventListener('change', (event) => {
  if (event.target.classList.contains('priority-select')) {
    const select = event.target;
    const card = select.closest('.card');
    const newPriority = select.value;
    card.dataset.priority = newPriority;

    if (newPriority === "високий") {
      card.classList.add("priority-high");
    } else {
      card.classList.remove("priority-high");
    } 
  }
});
*/

//Валідація ціни на від'ємне значення
const priceInput = document.querySelector("#price");
priceInput.addEventListener("input", () => {
  if (priceInput.value !== "" && Number(priceInput.value) < 0) {
    priceInput.setCustomValidity("Ціна має бути невід’ємною!");
  } else {
    priceInput.setCustomValidity("");
  }
});
/*
// Обробник сабміту форми, додавання нового бажання в
// масив та перерендер без перезавантаження
const form = document.querySelector("#wish-form");
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const titleInput = document.querySelector("#title");
  const prioritySelect = document.querySelector("#priority");

  const title = titleInput.value.trim();
  const price = Number(priceInput.value);
  const priority = prioritySelect.value;

  const newWish = {
    title: title,
    price: price,
    priority: priority,
  };

  wishArray.push(newWish);

  renderWishlist(wishArray);
  form.reset();
});
*/
function calculateTotal(array) {
  let sum = 0;
  for (const wish of array) {
    sum += wish.price;
  }
  return sum;
}

//підраховує суму усіх бажань, перевіряє пріоритетність кожного бажання,
//позначаючи бажання з високою пріоритетністю
function summary(array) {
  let sum = 0;
  for (let i = 0; i < array.length; i++) {
    let wish = array[i];
    sum += wish.price;
    if (wish.priority === "високий") {
      console.log(`Дуже хочу: "${wish.title}" — ${wish.price} грн`);
    } else {
      console.log(`Бажання: "${wish.title}" — ${wish.price} грн`);
    }
  }
  return sum;
}
console.log(`Загальна вартість бажань: ${summary(wishArray)} грн`);

//перевіряє чи вписується бажання у заданий бюджет
const withinBudget = (price, budget) => price <= budget;

let budget = 400;
for (const wish of wishArray) {
  if (withinBudget(wish.price, budget)) {
    console.log(`${wish.title} is affordable`);
  } else console.log(`${wish.title} is too expensive`);
}
