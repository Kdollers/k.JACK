/**
 * appHelpContent.js — the Help guide each JENESIS application shows.
 *
 * A Seller at a till, an accountant keeping the books, the person who looks
 * after the network, and whoever configures the program are four different
 * people doing four different jobs. They used to be given the same guide,
 * which meant each of them had to read past a great deal that had nothing to
 * do with them — and, worse, the Seller's guide carried accounting
 * instructions a Seller is not allowed to carry out.
 *
 * So each application now has its own guide, and it is chosen automatically
 * from the application the user opened. Nobody is ever asked which guide they
 * want: the question would be meaningless to them and easy to answer wrong.
 *
 * The guides are deliberately narrow. The Seller's guide covers the counter —
 * sales, product search, customers, receipts, printing, returns, stock and
 * shortcuts — and says nothing about accounting, because a Seller cannot post
 * a journal entry. The Maintenance guide covers the service and the network,
 * and holds no accounting, sales or stock instructions at all.
 *
 * Structure of a section, identical to helpContent.js so the two can be read
 * the same way:
 *   title, purpose, where, steps[], expected, notes[]
 *
 * Every guide ends with the same credit, in every language: JENESIS is
 * created and developed by KAYIGANWA JACQUES.
 *
 * These guides document the program as it is. Nothing here describes a
 * feature that does not exist in JENESIS.
 *
 * GENERATED FILE — edit scripts/helpgen/content/{en,fr,rw}.json and run
 * npm run help:build. Editing this file by hand loses the change on the
 * next build.
 */

export const APP_HELP_ORDER = {
  seller: ["seller_interface", "seller_sales", "seller_search", "seller_customers", "seller_receipts", "seller_printing", "seller_returns", "seller_stock", "seller_tools", "seller_shortcuts", "seller_troubleshooting", "credits"],
  admin: ["admin_dashboard", "admin_accounting", "admin_purchases", "admin_parties", "admin_taxes", "admin_reports", "admin_records", "admin_companies", "admin_currencies", "admin_backup", "admin_permissions", "admin_functions", "admin_shortcuts", "credits"],
  maintenance: ["maint_interface", "maint_network", "maint_connect", "maint_manage", "maint_backups", "maint_troubleshooting", "maint_settings", "maint_shortcuts", "credits"],
  settings: ["set_overview", "set_companies", "set_currencies", "set_access_point", "set_printers", "set_receipts", "set_backup", "set_languages", "set_theme", "set_preferences", "set_options", "set_troubleshooting", "credits"]
};

export const APP_HELP = {
  seller: {
    en: {
      guideTitle: "How to use JENESIS Seller",
      guideIntro: "A short guide to selling at the counter: recording a sale, finding a product, taking payment, printing a receipt, and putting goods back when a customer returns them.",
      closingNote: "Every sale you record is balanced in the accounts for you. This guide covers the counter; anything to do with the books belongs to JENESIS Accounting & Business.",
      sections: {
        seller_interface: {
          title: "The Seller screen",
          purpose: "Selling at the counter. Everything you need for a sale is on this screen and nothing else gets in the way.",
          where: "JENESIS Seller (the red application). It opens on the sales screen.",
          steps: [
            "Look at the left column: it lists where you can go — Dashboard, Sales, Customers, Inventory, Help.",
            "The top bar shows the company you are working in, today's date, the calculator, the Messenger, the language and your name.",
            "The middle of the screen is where a sale is built up: the customer, then the items.",
          ],
          expected: "You can see the shop's figures for today and start a sale without opening any other screen.",
          notes: [
            "The colour of the application is red. If the bar is blue you are in JENESIS Accounting & Business, which holds the books rather than the till.",
            "Your name is shown at the top right. Every sale you record is stored against it.",
          ]
        },
        seller_sales: {
          title: "Recording a sale",
          purpose: "Record what a customer buys. The sale, the stock and the accounts are all updated together, so you do not enter the same thing twice.",
          where: "Sales → New sale (or press F2).",
          steps: [
            "Choose the customer, or leave it as the walk-in customer if they do not have an account.",
            "Add each item: pick the product, then the quantity. Quantities can be fractions — half a kilo is 0.5.",
            "Check the price and the total at the bottom.",
            "Choose how the customer pays: cash, bank, or mobile money.",
            "Press Save (or record the payment) to finish.",
          ],
          expected: "The sale is saved, the stock of each item falls by exactly what was sold, and the accounting entry is made for you. A sale of 1.25 kg takes 1.25 kg out of stock — not one kilo, and not two.",
          notes: [
            "You cannot sell more than you hold. If the program refuses the sale, check the stock level of that item first.",
            "A sale is recorded the moment you save it. To correct a saved sale, record a return rather than editing it.",
          ]
        },
        seller_search: {
          title: "Finding a product",
          purpose: "Find what the customer is asking for quickly, by name or by the code printed on it.",
          where: "The product box on a sale, or Inventory → Products.",
          steps: [
            "Type part of the name, or the whole code, into the product box.",
            "The list shortens as you type; pick the item you want.",
            "If nothing appears, the product may not be set up yet — an administrator adds products in JENESIS Accounting & Business.",
          ],
          expected: "The product is added to the sale with its price and the stock you have left.",
          notes: [
            "Searching looks at both the name and the code, so the shorter code is often faster at a busy counter.",
            "The stock you have left is shown next to the product, so you can answer a customer without leaving the sale.",
          ]
        },
        seller_customers: {
          title: "Customers",
          purpose: "Sell on credit to a customer you know, and see what they owe.",
          where: "Customers in the left column.",
          steps: [
            "Open Customers to see every customer and the balance each one owes.",
            "To add one, press New customer and fill in the name and, if you have it, the telephone number.",
            "Choose the customer on a sale when they are buying on account rather than paying now.",
          ],
          expected: "A sale on account raises what that customer owes. When they pay you later, the balance falls.",
          notes: [
            "A customer who pays each time does not need an account: leave the sale on the walk-in customer.",
            "You can see what a customer owes, but only an administrator can write a debt off.",
          ]
        },
        seller_receipts: {
          title: "Receipts and taking payment",
          purpose: "Take the money and give the customer a receipt that matches what they bought.",
          where: "The payment part of a sale, and Sales → the list of sales.",
          steps: [
            "Choose how the customer pays: cash, bank, or mobile money.",
            "Type how much they gave you; the change is worked out for you.",
            "Save the sale, then print the receipt.",
            "To give money back, record a refund: it is a payment with a minus amount, and the money comes out of the till, the bank or the mobile money account you choose.",
          ],
          expected: "The money is recorded against the account you chose, and the customer's balance falls by what they paid.",
          notes: [
            "A refund is written as a negative amount. It takes money out of the account, and the receipt and the accounts both show it as a refund.",
            "You cannot give back more than the customer paid on that sale.",
          ]
        },
        seller_printing: {
          title: "Printing a receipt and using templates",
          purpose: "Print a receipt or invoice for the customer on the counter printer using JENESIS Seller's independent printing profile, company logo and customized document template.",
          where: "The Print receipt button on a sale or saved invoice, configured in JENESIS Settings & Access Point → Printing.",
          steps: [
            "On a sale or saved invoice, press Print receipt (or F3 / Ctrl+P). The document prints using the active Seller printing profile.",
            "To adjust paper size (58 mm, 80 mm, A4 or custom width), typography, margins, independent company logo or custom document template, open JENESIS Settings & Access Point → Printing and select the JENESIS Seller profile.",
            "Use the live preview and Print a test receipt to verify alignment before serving customers.",
            "Save the profile settings; JENESIS Seller automatically picks up the updated profile.",
          ],
          expected: "Receipts and invoices print cleanly on the chosen paper with the company logo, exact currency formatting (including zero-decimal currencies such as XAF and RWF) and custom footer.",
          notes: [
            "Printing profiles and company logos are independent per application: changes to JENESIS Seller do not overwrite JENESIS Accounting & Business printing settings.",
            "Zero-decimal currencies (such as XAF/FCFA and RWF) display whole amounts with no trailing .00, while decimal currencies show their exact minor units.",
            "Printing a receipt never duplicates the sale.",
          ]
        },
        seller_returns: {
          title: "Returns and refunds",
          purpose: "Put goods back and give money back, so the stock and the till both tell the truth.",
          where: "A new sale, or a credit note against a saved invoice.",
          steps: [
            "To take goods back on the till, record the item with a negative quantity — for half a kilo returned, type -0.5.",
            "To refund a whole invoice, open the sale and raise a credit note. Say whether the goods are coming back into stock.",
            "To give money back, record a payment with a minus amount.",
          ],
          expected: "Returned goods go back into stock, and the money you give back comes out of the till, the bank or the mobile money account.",
          notes: [
            "A credit note is the proper way to return goods against an invoice: it records why, and it can put the stock back at the same time.",
            "A negative line on a sale is the quick correction at the counter. Both work; the credit note is the one that leaves a full explanation.",
            "A receipt that includes a return says so, so the customer can see goods went back rather than being sold a negative quantity.",
          ]
        },
        seller_stock: {
          title: "Checking what is in stock",
          purpose: "Answer a customer's question, or check before you promise something, without leaving the counter.",
          where: "Inventory → Products, and the stock figure shown next to each product on a sale.",
          steps: [
            "Open Inventory → Products to see what you hold of everything.",
            "On a sale, the stock left is shown next to the product as you pick it.",
            "Use the search box to find one product quickly.",
          ],
          expected: "You can see how much of an item you hold before you sell it.",
          notes: [
            "The stock figure is what is left after everything already sold, so it is the truth at this moment.",
            "Fractions are kept: if you hold 2.5 kg, you see 2.5 and not 2.",
            "Only an administrator can change what you hold; a count is the proper way to correct it.",
          ]
        },
        seller_tools: {
          title: "Tools, active company, startup connection and boundaries",
          purpose: "Use the built-in Calculator and LAN Messenger at the counter, understand active company and currency display, and know which tasks belong to other JENESIS applications.",
          where: "The top header bar (Company indicator, Calculator icon, Messenger icon) and the Startup Database & Network screen shown before sign-in.",
          steps: [
            "Before signing in, choose either a local company database on this computer (Host / Local mode) or connect to a JENESIS Host computer over the local network (Network Client mode over HTTPS/TLS).",
            "After sign-in, check the active company name and currency in the header. If your administrator granted access to more than one company, switch companies cleanly from the company selector.",
            "Press Ctrl+Shift+C (or click the Calculator icon) to open the built-in Calculator for quick counter calculations.",
            "Press Ctrl+Shift+M (or click the Messenger icon) to exchange internal messages with colleagues connected to the same JENESIS service.",
          ],
          expected: "You work in the right company and currency with Calculator and Messenger always one shortcut away, connected either locally or securely over LAN.",
          notes: [
            "JENESIS Seller is intentionally restricted to counter sales, customers, returns, receipts and stock checks. Purchasing, banking, company creation, currency setup, user management and backup/restore belong to JENESIS Accounting & Business or JENESIS Settings & Access Point.",
            "Every sale you record uses the active company's configured currency and tax rules automatically.",
          ]
        },
        seller_shortcuts: {
          title: "Keyboard shortcuts",
          purpose: "Work faster at the counter without reaching for the mouse.",
          where: "Anywhere in JENESIS Seller. Press F1 for the full list.",
          steps: [
            "F1 — open this guide.",
            "F2 — start a new sale.",
            "Ctrl+Shift+K — the calculator.",
            "Ctrl+Shift+C — customers.",
            "Alt+T — change the light or dark appearance.",
            "Alt+L — change the language.",
          ],
          expected: "The screen you asked for opens straight away.",
          notes: [
            "Shortcuts stay out of the way while you are typing, so typing a product name never triggers one by accident.",
            "A shortcut only works if you are allowed to do what it does.",
          ]
        },
        seller_troubleshooting: {
          title: "When something goes wrong",
          purpose: "Sort out the handful of problems that happen at a counter, or know who to call.",
          where: "Anywhere in JENESIS Seller.",
          steps: [
            "'I cannot sell this item' — you are out of it, or you have less than you are trying to sell. Check the stock level.",
            "'The printer did nothing' — check it is switched on, has paper and is not showing a fault. Print a test receipt from Settings → Printing to check.",
            "'The receipt is cut off' — the paper size may be wrong for your printer. Open Settings → Printing and choose 58 mm or 80 mm to match the roll.",
            "'I typed the wrong amount' — do not edit the saved sale. Record a return or a refund so the accounts keep a true history.",
            "'I am locked out' — wait a few minutes and try again, or ask an administrator to reset your password.",
          ],
          expected: "You know what the message means and what to do next.",
          notes: [
            "Nothing you do at the counter can lose the accounts: a correction is always recorded as a correction, never erased.",
            "If the program will not start at all, or a screen is blank, that is a job for JENESIS Network & Maintenance.",
          ]
        },
        credits: {
          title: "Who made JENESIS",
          purpose: "Know who to contact about the program.",
          where: "This section appears at the end of every JENESIS guide.",
          steps: [
            "JENESIS is created and developed by KAYIGANWA JACQUES.",
          ],
          expected: "You know who the program belongs to and who develops it.",
          notes: [
            "This guide documents the program as it is. It describes only features that exist in JENESIS.",
          ]
        },
      }
    },
    fr: {
      guideTitle: "Comment utiliser JENESIS Vendeur",
      guideIntro: "Un guide court pour vendre au comptoir : enregistrer une vente, trouver un produit, encaisser, imprimer un reçu, et reprendre des marchandises lorsqu'un client les rapporte.",
      closingNote: "Chaque vente que vous enregistrez est équilibrée dans les comptes pour vous. Ce guide couvre le comptoir ; tout ce qui concerne les livres appartient à JENESIS Comptabilité & Gestion.",
      sections: {
        seller_interface: {
          title: "L'écran du vendeur",
          purpose: "Vendre au comptoir. Tout ce dont vous avez besoin pour une vente est sur cet écran, et rien d'autre ne vous gêne.",
          where: "JENESIS Vendeur (l'application rouge). Elle s'ouvre sur l'écran des ventes.",
          steps: [
            "Regardez la colonne de gauche : elle indique où vous pouvez aller — Tableau de bord, Ventes, Clients, Stocks, Aide.",
            "La barre du haut montre l'entreprise dans laquelle vous travaillez, la date du jour, la calculatrice, le Messenger, la langue et votre nom.",
            "Le milieu de l'écran est l'endroit où la vente se construit : le client, puis les articles.",
          ],
          expected: "Vous voyez les chiffres du jour et pouvez commencer une vente sans ouvrir un autre écran.",
          notes: [
            "La couleur de l'application est le rouge. Si la barre est bleue, vous êtes dans JENESIS Comptabilité & Gestion, qui contient la comptabilité et non la caisse.",
            "Votre nom s'affiche en haut à droite. Chaque vente que vous enregistrez est conservée sous ce nom.",
          ]
        },
        seller_sales: {
          title: "Enregistrer une vente",
          purpose: "Enregistrer ce qu'un client achète. La vente, le stock et la comptabilité sont mis à jour ensemble, vous ne saisissez donc pas deux fois la même chose.",
          where: "Ventes → Nouvelle vente (ou appuyez sur F2).",
          steps: [
            "Choisissez le client, ou laissez le client de passage s'il n'a pas de compte.",
            "Ajoutez chaque article : choisissez le produit, puis la quantité. Les quantités peuvent être fractionnaires — un demi-kilo s'écrit 0,5.",
            "Vérifiez le prix et le total en bas.",
            "Choisissez comment le client paie : espèces, banque ou argent mobile.",
            "Appuyez sur Enregistrer (ou enregistrez le paiement) pour terminer.",
          ],
          expected: "La vente est enregistrée, le stock de chaque article baisse exactement de ce qui a été vendu, et l'écriture comptable est faite pour vous. Une vente de 1,25 kg retire 1,25 kg du stock — pas un kilo, ni deux.",
          notes: [
            "Vous ne pouvez pas vendre plus que ce que vous avez. Si le programme refuse la vente, vérifiez d'abord le stock de cet article.",
            "Une vente est enregistrée dès que vous la sauvegardez. Pour corriger une vente déjà enregistrée, faites un retour plutôt que de la modifier.",
          ]
        },
        seller_search: {
          title: "Trouver un produit",
          purpose: "Trouver rapidement ce que le client demande, par son nom ou par le code qui y figure.",
          where: "La case produit sur une vente, ou Stocks → Produits.",
          steps: [
            "Tapez une partie du nom, ou le code entier, dans la case produit.",
            "La liste se raccourcit au fur et à mesure ; choisissez l'article voulu.",
            "Si rien n'apparaît, le produit n'est peut-être pas encore créé — un administrateur ajoute les produits dans JENESIS Comptabilité & Gestion.",
          ],
          expected: "Le produit est ajouté à la vente avec son prix et le stock qu'il vous reste.",
          notes: [
            "La recherche porte sur le nom et sur le code : le code, plus court, est souvent plus rapide quand il y a du monde.",
            "Le stock restant s'affiche à côté du produit, vous pouvez donc répondre au client sans quitter la vente.",
          ]
        },
        seller_customers: {
          title: "Les clients",
          purpose: "Vendre à crédit à un client que vous connaissez, et voir ce qu'il doit.",
          where: "Clients dans la colonne de gauche.",
          steps: [
            "Ouvrez Clients pour voir chaque client et le solde de ce qu'il doit.",
            "Pour en ajouter un, appuyez sur Nouveau client et remplissez le nom et, si vous l'avez, le numéro de téléphone.",
            "Choisissez le client sur une vente lorsqu'il achète à crédit plutôt que de payer tout de suite.",
          ],
          expected: "Une vente à crédit augmente ce que ce client doit. Lorsqu'il vous paie plus tard, le solde baisse.",
          notes: [
            "Un client qui paie à chaque fois n'a pas besoin de compte : laissez la vente sur le client de passage.",
            "Vous pouvez voir ce qu'un client doit, mais seul un administrateur peut annuler une dette.",
          ]
        },
        seller_receipts: {
          title: "Les reçus et l'encaissement",
          purpose: "Prendre l'argent et donner au client un reçu conforme à ce qu'il a acheté.",
          where: "La partie paiement d'une vente, et Ventes → la liste des ventes.",
          steps: [
            "Choisissez comment le client paie : espèces, banque ou argent mobile.",
            "Tapez ce qu'il vous a donné ; la monnaie est calculée pour vous.",
            "Enregistrez la vente, puis imprimez le reçu.",
            "Pour rendre de l'argent, enregistrez un remboursement : c'est un paiement avec un montant négatif, et l'argent sort de la caisse, de la banque ou du compte d'argent mobile que vous choisissez.",
          ],
          expected: "L'argent est enregistré sur le compte choisi, et le solde du client baisse de ce qu'il a payé.",
          notes: [
            "Un remboursement s'écrit avec un montant négatif. Il retire l'argent du compte, et le reçu comme la comptabilité le présentent comme un remboursement.",
            "Vous ne pouvez pas rendre plus que ce que le client a payé sur cette vente.",
          ]
        },
        seller_printing: {
          title: "Imprimer un reçu et utiliser les modèles",
          purpose: "Imprimer un reçu ou une facture client sur l’imprimante du comptoir grâce au profil d’impression indépendant, au logo et au modèle personnalisé de JENESIS Vendeur.",
          where: "Le bouton Imprimer le reçu sur une vente ou une facture enregistrée, configuré dans JENESIS Paramètres & Point d’accès → Impression.",
          steps: [
            "Sur une vente ou une facture enregistrée, appuyez sur Imprimer le reçu (ou F3 / Ctrl+P). Le document s’imprime selon le profil actif de JENESIS Vendeur.",
            "Pour régler le format de papier (58 mm, 80 mm, A4 ou largeur personnalisée), la police, les marges, le logo indépendant de l’entreprise ou le modèle de document, ouvrez JENESIS Paramètres & Point d’accès → Impression et choisissez le profil JENESIS Vendeur.",
            "Utilisez l’aperçu en direct et Imprimer un reçu de test pour contrôler l’alignement avant de servir les clients.",
            "Enregistrez le profil ; JENESIS Vendeur applique automatiquement les réglages mis à jour.",
          ],
          expected: "Les reçus et factures s’impriment proprement sur le papier choisi avec le logo, le format exact de la devise (y compris sans décimales pour XAF et RWF) et le pied de page personnalisé.",
          notes: [
            "Les profils d’impression et logos sont indépendants par application : modifier JENESIS Vendeur ne change pas les réglages de JENESIS Comptabilité & Gestion.",
            "Les devises sans décimales (comme XAF/FCFA et RWF) s’affichent en nombres entiers sans .00 superflu.",
            "Réimprimer un reçu ne crée jamais de doublon de vente.",
          ]
        },
        seller_returns: {
          title: "Les retours et les remboursements",
          purpose: "Reprendre des marchandises et rendre de l'argent, pour que le stock et la caisse disent tous les deux la vérité.",
          where: "Une nouvelle vente, ou un avoir sur une facture enregistrée.",
          steps: [
            "Pour reprendre des marchandises à la caisse, enregistrez l'article avec une quantité négative — pour un demi-kilo rendu, tapez -0,5.",
            "Pour rembourser une facture entière, ouvrez la vente et créez un avoir. Indiquez si les marchandises reviennent en stock.",
            "Pour rendre de l'argent, enregistrez un paiement avec un montant négatif.",
          ],
          expected: "Les marchandises retournées rentrent en stock, et l'argent que vous rendez sort de la caisse, de la banque ou du compte d'argent mobile.",
          notes: [
            "L'avoir est la bonne façon de reprendre des marchandises sur une facture : il enregistre pourquoi, et il peut remettre le stock en même temps.",
            "Une ligne négative sur une vente est la correction rapide à la caisse. Les deux fonctionnent ; l'avoir est celui qui laisse une explication complète.",
            "Un reçu qui comporte un retour le dit, afin que le client voie que des marchandises sont revenues plutôt qu'une quantité négative vendue.",
          ]
        },
        seller_stock: {
          title: "Vérifier ce qu'il y a en stock",
          purpose: "Répondre à la question d'un client, ou vérifier avant de promettre quelque chose, sans quitter le comptoir.",
          where: "Stocks → Produits, et le chiffre de stock affiché à côté de chaque produit sur une vente.",
          steps: [
            "Ouvrez Stocks → Produits pour voir ce que vous avez de tout.",
            "Sur une vente, le stock restant s'affiche à côté du produit quand vous le choisissez.",
            "Utilisez la recherche pour trouver vite un produit.",
          ],
          expected: "Vous voyez combien vous avez d'un article avant de le vendre.",
          notes: [
            "Le chiffre du stock est ce qui reste après tout ce qui a déjà été vendu : c'est la vérité à cet instant.",
            "Les fractions sont conservées : si vous avez 2,5 kg, vous voyez 2,5 et non 2.",
            "Seul un administrateur peut modifier ce que vous avez ; un inventaire est la bonne façon de le corriger.",
          ]
        },
        seller_tools: {
          title: "Outils, entreprise active, connexion réseau et limites",
          purpose: "Utiliser la Calculatrice intégrée et la Messagerie locale au comptoir, vérifier l’entreprise et la devise actives, et connaître les fonctions réservées aux autres applications JENESIS.",
          where: "La barre supérieure (indicateur d’entreprise, Calculatrice, Messagerie) et l’écran de démarrage affiché avant la connexion.",
          steps: [
            "Avant la connexion, choisissez soit une base locale sur cet ordinateur (Mode Hôte / Local), soit la connexion à un poste Hôte JENESIS sur le réseau local (Mode Client réseau via HTTPS/TLS).",
            "Après connexion, vérifiez le nom de l’entreprise active et sa devise dans l’en-tête. Si votre administrateur vous autorise plusieurs entreprises, basculez proprement depuis le sélecteur d’entreprise.",
            "Appuyez sur Ctrl+Maj+C (ou cliquez sur l’icône Calculatrice) pour ouvrir la calculatrice intégrée au comptoir.",
            "Appuyez sur Ctrl+Maj+M (ou cliquez sur l’icône Messagerie) pour échanger des messages internes avec vos collègues reliés au même service JENESIS.",
          ],
          expected: "Vous travaillez dans la bonne entreprise et la bonne devise, avec la Calculatrice et la Messagerie accessibles en un raccourci, en mode local ou réseau sécurisé.",
          notes: [
            "JENESIS Vendeur est volontairement limité aux ventes au comptoir, aux clients, aux retours, aux reçus et à la consultation du stock. Les achats, la banque, la création d’entreprise, les devises, les utilisateurs et les sauvegardes relèvent de JENESIS Comptabilité & Gestion ou JENESIS Paramètres & Point d’accès.",
            "Chaque vente applique automatiquement la devise et les taxes configurées pour l’entreprise active.",
          ]
        },
        seller_shortcuts: {
          title: "Les raccourcis clavier",
          purpose: "Travailler plus vite au comptoir sans chercher la souris.",
          where: "N'importe où dans JENESIS Vendeur. Appuyez sur F1 pour la liste complète.",
          steps: [
            "F1 — ouvrir ce guide.",
            "F2 — commencer une nouvelle vente.",
            "Ctrl+Maj+K — la calculatrice.",
            "Ctrl+Maj+C — les clients.",
            "Alt+T — changer l'apparence claire ou sombre.",
            "Alt+L — changer la langue.",
          ],
          expected: "L'écran demandé s'ouvre immédiatement.",
          notes: [
            "Les raccourcis ne se déclenchent pas pendant que vous tapez : écrire un nom de produit n'en déclenche aucun par accident.",
            "Un raccourci ne fonctionne que si vous avez le droit de faire ce qu'il fait.",
          ]
        },
        seller_troubleshooting: {
          title: "Quand quelque chose ne va pas",
          purpose: "Régler les quelques problèmes qui arrivent à un comptoir, ou savoir qui appeler.",
          where: "N'importe où dans JENESIS Vendeur.",
          steps: [
            "« Je ne peux pas vendre cet article » — vous n'en avez plus, ou vous en avez moins que ce que vous essayez de vendre. Vérifiez le stock.",
            "« L'imprimante n'a rien fait » — vérifiez qu'elle est allumée, qu'elle a du papier et qu'elle n'affiche pas d'erreur. Imprimez un reçu de test depuis Paramètres → Impression pour vérifier.",
            "« Le reçu est coupé » — le format de papier ne correspond peut-être pas à votre imprimante. Ouvrez Paramètres → Impression et choisissez 58 mm ou 80 mm selon le rouleau.",
            "« Je me suis trompé de montant » — ne modifiez pas la vente enregistrée. Faites un retour ou un remboursement pour que la comptabilité garde un historique fidèle.",
            "« Je suis bloqué » — attendez quelques minutes et réessayez, ou demandez à un administrateur de réinitialiser votre mot de passe.",
          ],
          expected: "Vous savez ce que le message signifie et quoi faire ensuite.",
          notes: [
            "Rien de ce que vous faites au comptoir ne peut perdre la comptabilité : une correction est toujours enregistrée comme une correction, jamais effacée.",
            "Si le programme ne démarre pas du tout, ou si un écran est blanc, c'est le travail de JENESIS Réseau & Maintenance.",
          ]
        },
        credits: {
          title: "Qui a fait JENESIS",
          purpose: "Savoir qui contacter au sujet du programme.",
          where: "Cette section figure à la fin de chaque guide JENESIS.",
          steps: [
            "JENESIS est créé et développé par KAYIGANWA JACQUES.",
          ],
          expected: "Vous savez à qui appartient le programme et qui le développe.",
          notes: [
            "Ce guide documente le programme tel qu'il est. Il ne décrit que des fonctions qui existent dans JENESIS.",
          ]
        },
      }
    },
    rw: {
      guideTitle: "Uburyo bwo gukoresha JENESIS Umucuruzi",
      guideIntro: "Ubufasha bugufi bwo kugurisha ku meza yo kwishyuriraho: kwandika igurisha, gushaka igicuruzwa, kwakira amafaranga, gucapa inyemezabwishyu, no kwakira ibicuruzwa igihe umukiriya abisubije.",
      closingNote: "Buri gurisha wanditse riringanizwa mu ibaruramari. Ubu bufasha bukubiyemo imashini yo kwishyuriraho; ibyerekeye ibitabo ni ibya JENESIS Ibaruramari & Ubucuruzi.",
      sections: {
        seller_interface: {
          title: "Ipaji y'umucuruzi",
          purpose: "Kugurisha ku meza yo kwishyuriraho. Icyo ukeneye cyose mu kugurisha kiri kuri iyi paji, nta kindi kiguhagarara imbere.",
          where: "JENESIS Umucuruzi (porogaramu itukura). Ifungura ipaji yo kugurisha.",
          steps: [
            "Reba inkingi ibumoso: yerekana aho ushobora kujya — Imbonerahamwe, Igurisha, Abakiriya, Ububiko, Ubufasha.",
            "Umurongo wo hejuru werekana sosiyete ukoreramo, itariki y'uyu munsi, imashini ibara, Messenger, ururimi n'izina ryawe.",
            "Hagati ya paji niho igurisha ryubakwa: umukiriya, hanyuma ibicuruzwa.",
          ],
          expected: "Ubona imibare y'uyu munsi kandi ushobora gutangira kugurisha utafunguye indi paji.",
          notes: [
            "Ibara rya porogaramu ni umutuku. Niba umurongo uri ubururu, uri muri JENESIS Ibaruramari & Ubucuruzi, ifite ibitabo by'ibaruramari atari imashini yo kwishyuriraho.",
            "Izina ryawe riri hejuru iburyo. Igurisha ryose wanditse rijyanishwa n'iryo zina.",
          ]
        },
        seller_sales: {
          title: "Kwandika igurisha",
          purpose: "Kwandika ibyo umukiriya aguze. Igurisha, ububiko n'ibaruramari bivugururwa icyarimwe, bityo ntiwandika ikintu kimwe kabiri.",
          where: "Igurisha → Igurisha rishya (cyangwa kanda F2).",
          steps: [
            "Hitamo umukiriya, cyangwa usige ari umukiriya w'inzira niba atafite konti.",
            "Ongeraho buri kintu: hitamo igicuruzwa, hanyuma ingano. Ingano zishobora kuba ibice — nusu kilo yandikwa 0.5.",
            "Reba igiciro n'igiteranyo hasi.",
            "Hitamo uko umukiriya yishyura: amafaranga mu ntoki, banki, cyangwa Mobile Money.",
            "Kanda Bika (cyangwa andike ubwishyu) kugira ngo urangize.",
          ],
          expected: "Igurisha rirabitswe, ububiko bwa buri kintu buragabanuka n'ingano nyayo yaguzwe, kandi inyandiko y'ibaruramari ikorwa. Kugurisha 1.25 kg bikura 1.25 kg mu bubiko — atari kilo imwe, kandi atari ebyiri.",
          notes: [
            "Ntushobora kugurisha ibirenze ibyo ufite. Niba porogaramu yanga igurisha, banza urebe ingano y'ububiko bw'icyo kintu.",
            "Igurisha ryandikwa ako kanya uribikishije. Kugira ngo ukosore igurisha ryabitswe, andika isubizwa aho kurihindura.",
          ]
        },
        seller_search: {
          title: "Gushaka igicuruzwa",
          purpose: "Kubona vuba icyo umukiriya asaba, ukoresheje izina cyangwa kode iriho.",
          where: "Agasanduku k'igicuruzwa ku igurisha, cyangwa Ububiko → Ibicuruzwa.",
          steps: [
            "Andika igice cy'izina, cyangwa kode yose, mu gasanduku k'igicuruzwa.",
            "Urutonde ruragabanuka uko wandika; hitamo icyo ushaka.",
            "Niba nta kintu kigaragara, igicuruzwa gishobora kuba kitarakorwa — umuyobozi yongeramo ibicuruzwa muri JENESIS Ibaruramari & Ubucuruzi.",
          ],
          expected: "Igicuruzwa cyongerwa ku igurisha hamwe n'igiciro cyacyo n'ububiko busigaye.",
          notes: [
            "Gushaka bireba izina na kode, bityo kode ngufi akenshi irihuta iyo hari abantu benshi.",
            "Ububiko busigaye bwerekanwa iruhande rw'igicuruzwa, ushobora gusubiza umukiriya udasohotse ku igurisha.",
          ]
        },
        seller_customers: {
          title: "Abakiriya",
          purpose: "Kugurisha ku ideni ku mukiriya uzi, no kureba ibyo arimo.",
          where: "Abakiriya mu nkingi ibumoso.",
          steps: [
            "Fungura Abakiriya kugira ngo urebe buri mukiriya n'ibyo arimo.",
            "Kugira ngo wongereho umwe, kanda Umukiriya mushya maze wuzuze izina na nimero ya telefoni niba uyifite.",
            "Hitamo umukiriya ku igurisha iyo aguze ku ideni aho kwishyura ako kanya.",
          ],
          expected: "Kugurisha ku ideni byongera ibyo uwo mukiriya arimo. Iyo yishyuye nyuma, ibyo arimo biragabanuka.",
          notes: [
            "Umukiriya wishyura buri gihe ntabwo akeneye konti: siga igurisha ku mukiriya w'inzira.",
            "Ushobora kureba ibyo umukiriya arimo, ari umuyobozi gusa ushobora guhanagura ideni.",
          ]
        },
        seller_receipts: {
          title: "Inyemezabwishyu no kwakira amafaranga",
          purpose: "Kwakira amafaranga no guha umukiriya inyemezabwishyu ihuye n'ibyo yaguze.",
          where: "Igice cy'ubwishyu ku igurisha, na Igurisha → urutonde rw'igurisha.",
          steps: [
            "Hitamo uko umukiriya yishyura: amafaranga mu ntoki, banki, cyangwa Mobile Money.",
            "Andika ibyo yaguhaye; ibyo usubiza abarirwa.",
            "Bika igurisha, hanyuma capa inyemezabwishyu.",
            "Kugira ngo usubize amafaranga, andika isubizwa: ni ubwishyu bufite ingano ifite akamenyetso k'ubusa, kandi amafaranga ava mu isanduku, muri banki cyangwa kuri konti ya Mobile Money wahisemo.",
          ],
          expected: "Amafaranga yandikwa kuri konti wahisemo, kandi ibyo umukiriya arimo biragabanuka n'ibyo yishyuye.",
          notes: [
            "Isubizwa ryandikwa rifite ingano ifite akamenyetso k'ubusa. Rikura amafaranga kuri konti, kandi inyemezabwishyu n'ibaruramari byerekana ko ari isubizwa.",
            "Ntushobora gusubiza ibirenze ibyo umukiriya yishyuye kuri iryo gurisha.",
          ]
        },
        seller_printing: {
          title: "Gucapa inyemezabuguzi no gukoresha imiterere",
          purpose: "Gucapa inyemezabuguzi cyangwa fagitire y’umukiriya ku icapiro ryo ku meza ukoresheje umwirondoro w’icapiro wigenga wa JENESIS Umucuruzi, ikirango cy’ikigo n’imiterere yihariye.",
          where: "Buto yo gucapa inyemezabuguzi ku igurisha cyangwa fagitire yabitswe, ishyirwaho muri JENESIS Igenamiterere & Ahantu ho Kwinjirira → Icapo.",
          steps: [
            "Ku igurisha cyangwa fagitire yabitswe, kanda Gucapa inyemezabuguzi (cyangwa F3 / Ctrl+P). Inyandiko icapwa hakurikijwe umwirondoro w’icapiro wa JENESIS Umucuruzi.",
            "Kugira ngo uhindure ingano y’urupapuro (58 mm, 80 mm, A4 cyangwa ubugari wihitiyemo), inyuguti, imbibi, ikirango cyigenga cy’ikigo cyangwa imiterere y’inyandiko, fungura JENESIS Igenamiterere & Ahantu ho Kwinjirira → Icapo uhitemo umwirondoro wa JENESIS Umucuruzi.",
            "Koresha kureba mbere yo gucapa no Gucapa inyemezabuguzi y’igerageza mbere yo kwakira abakiriya.",
            "Bika amagenamiterere ; JENESIS Umucuruzi ihita ikoresha impinduka nshya.",
          ],
          expected: "Inyemezabuguzi na fagitire bicapwa neza ku rupapuro wahisemo bifite ikirango, imigaragarire nyayo y’amafaranga (harimo amafaranga adafite ibice nka XAF na RWF) n’ubutumwa bwo hasi.",
          notes: [
            "Imyirondoro y’icapiro n’ibirango birigenga kuri buri porogaramu : guhindura JENESIS Umucuruzi ntibihindura imicapiro ya JENESIS Ibaruramari & Ubucuruzi.",
            "Amafaranga adafite ibice by’inyuma y’akitso (nka XAF/FCFA na RWF) agaragara nk’imibare yuzuye nta .00 idakenewe.",
            "Kongera gucapa inyemezabuguzi ntibikora igurisha rya kabiri.",
          ]
        },
        seller_returns: {
          title: "Ibyasubijwe n'amasubizwa",
          purpose: "Gusubiza ibicuruzwa no gusubiza amafaranga, kugira ngo ububiko n'isanduku byombi bivuge ukuri.",
          where: "Igurisha rishya, cyangwa inyemezabwishyu yo gusubiza ku nyemezabuguzi yabitswe.",
          steps: [
            "Kugira ngo wakire ibicuruzwa ku meza yo kwishyuriraho, andika igicuruzwa gifite ingano ifite akamenyetso k'ubusa — kuri nusu kilo yasubijwe, andika -0.5.",
            "Kugira ngo usubize inyemezabuguzi yose, fungura igurisha maze ukore inyemezabwishyu yo gusubiza. Vuga niba ibicuruzwa bisubira mu bubiko.",
            "Kugira ngo usubize amafaranga, andika ubwishyu bufite ingano ifite akamenyetso k'ubusa.",
          ],
          expected: "Ibicuruzwa byasubijwe bisubira mu bubiko, kandi amafaranga usubiza ava mu isanduku, muri banki cyangwa kuri konti ya Mobile Money.",
          notes: [
            "Inyemezabwishyu yo gusubiza ni bwo buryo bwiza bwo kwakira ibicuruzwa ku nyemezabuguzi: yandika impamvu, kandi ishobora gusubiza ububiko icyarimwe.",
            "Umurongo ufite akamenyetso k'ubusa ku igurisha ni ikosora ryihuse ku meza yo kwishyuriraho. Byombi birakora; inyemezabwishyu yo gusubiza ni yo isiga ibisobanuro byuzuye.",
            "Inyemezabwishyu irimo ibyasubijwe irabyerekana, kugira ngo umukiriya abone ko ibicuruzwa byasubijwe aho kuba ingano ifite akamenyetso k'ubusa yaguzwe.",
          ]
        },
        seller_stock: {
          title: "Kureba ibiri mu bubiko",
          purpose: "Gusubiza ikibazo cy'umukiriya, cyangwa kureba mbere yo kumusezeranya, udasohotse ku meza yo kwishyuriraho.",
          where: "Ububiko → Ibicuruzwa, n'umubare w'ububiko werekanwa iruhande rwa buri gicuruzwa ku igurisha.",
          steps: [
            "Fungura Ububiko → Ibicuruzwa kugira ngo urebe ibyo ufite kuri buri kintu.",
            "Ku igurisha, ububiko busigaye bwerekanwa iruhande rw'igicuruzwa igihe ugihisemo.",
            "Koresha agasanduku ko gushaka kugira ngo ubone igicuruzwa kimwe vuba.",
          ],
          expected: "Ubona ingano ufite y'ikintu mbere yo kukigurisha.",
          notes: [
            "Umubare w'ububiko ni ibyasigaye nyuma y'ibyaguzwe byose: ni ukuri muri uyu mwanya.",
            "Ibice birakomeza: niba ufite 2.5 kg, ureba 2.5 atari 2.",
            "Umuyobozi gusa ashobora guhindura ibyo ufite; kubara ububiko ni bwo buryo bwiza bwo kubikosora.",
          ]
        },
        seller_tools: {
          title: "Ibikoresho, ikigo gikora, ihuza ry’umuyoboro n’imbibi",
          purpose: "Gukoresha Mubarampuzandengo iri muri porogaramu n’Ubutumwa bw’imbere ku meza, kureba ikigo n’amafaranga bikora, no kumenya imirimo yagenewe izindi porogaramu za JENESIS.",
          where: "Umurongo wo hejuru (izina ry’ikigo, Mubarampuzandengo, Ubutumwa) n’ikirahure cyo gutangira cyerekanwa mbere yo kwinjira.",
          steps: [
            "Mbere yo kwinjira, hitamo ububiko bw’ikigo buri kuri iyi mudasobwa (Uburyo bwa mudasobwa y’ibanze) cyangwa uhuze na mudasobwa Nyir’ububiko ya JENESIS ku muyoboro w’imbere ukoresheje HTTPS/TLS.",
            "Umaze kwinjira, genzura izina ry’ikigo n’amafaranga bikora hejuru. Niba umuyobozi yaguhaye uburenganzira ku bigo birenze kimwe, hindura ikigo neza ukoresheje urutonde rw’ibigo.",
            "Kanda Ctrl+Shift+C (cyangwa ikimenyetso cya Mubarampuzandengo) kugira ngo ufungure mubarampuzandengo ihita ikora.",
            "Kanda Ctrl+Shift+M (cyangwa ikimenyetso cy’Ubutumwa) kugira ngo uhererekanye ubutumwa bw’imbere n’abakozi mukorana ku muyoboro umwe wa JENESIS.",
          ],
          expected: "Ukorera mu kigo nyacyo n’amafaranga nyayo, ufite Mubarampuzandengo n’Ubutumwa hafi yawe, haba kuri mudasobwa imwe cyangwa ku muyoboro wizewe.",
          notes: [
            "JENESIS Umucuruzi yagenewe gusa kugurisha ku meza, abakiriya, ibyasubijwe, inyemezabuguzi no kugenzura ububiko. Kugura, banki, gushinga ikigo, kugena amafaranga, gucunga abakoresha no kubika kopi bikorerwa muri JENESIS Ibaruramari & Ubucuruzi cyangwa JENESIS Igenamiterere & Ahantu ho Kwinjirira.",
            "Buri gurisha rihita rikoresha amafaranga n’imisoro byashyizweho ku kigo gikora.",
          ]
        },
        seller_shortcuts: {
          title: "Inzira ngufi za clavier",
          purpose: "Gukora vuba ku meza yo kwishyuriraho udashaka imbeba.",
          where: "Ahantu hose muri JENESIS Umucuruzi. Kanda F1 kugira ngo ubone urutonde rwose.",
          steps: [
            "F1 — fungura ubu bufasha.",
            "F2 — tangira igurisha rishya.",
            "Ctrl+Maj+K — imashini ibara.",
            "Ctrl+Maj+C — abakiriya.",
            "Alt+T — hindura imiterere y'umucyo cyangwa umwijima.",
            "Alt+L — hindura ururimi.",
          ],
          expected: "Ipaji wasabye irakinguka ako kanya.",
          notes: [
            "Inzira ngufi ntizikora igihe urimo wandika: kwandika izina ry'igicuruzwa ntibizatera iyo ari yo yose ku bw'impanuka.",
            "Inzira ngufi ikora gusa niba ufite uburenganzira bwo gukora icyo ikora.",
          ]
        },
        seller_troubleshooting: {
          title: "Iyo ikintu kitagenze neza",
          purpose: "Gukemura ibibazo bike bibaho ku meza yo kwishyuriraho, cyangwa kumenya uwo bahamagara.",
          where: "Ahantu hose muri JENESIS Umucuruzi.",
          steps: [
            "« Sinshobora kugurisha iki kintu » — nta cyo ugifite, cyangwa ufite gito ugerageza kugurisha. Reba ingano y'ububiko.",
            "« Icapa nta cyo ryakoze » — reba ko ryakongerewe, rifite impapuro kandi ridafite ikibazo. Capa inyemezabwishyu yo kugerageza uvuye mu Imiterere → Gucapa kugira ngo urebe.",
            "« Inyemezabwishyu iraciwe » — ingano y'urupapuro ishobora kuba itari yo ku icapa ryawe. Fungura Imiterere → Gucapa uhitemo 58 mm cyangwa 80 mm bihuye n'umuzingo.",
            "« Nanditse umubare utari wo » — ntuhindure igurisha ryabitswe. Andika isubizwa cyangwa isubizwa ry'amafaranga kugira ngo ibaruramari rigume rifite amateka nyayo.",
            "« Nafunzwe » — tegereza iminota mike wongere ugerageze, cyangwa usabe umuyobozi kuguhindurira ijambo ry'ibanga.",
          ],
          expected: "Uzi icyo ubutumwa busobanura n'icyo gukora nyuma.",
          notes: [
            "Nta cyo ukora ku meza yo kwishyuriraho gishobora gutakaza ibaruramari: ikosora ryandikwa nk'ikosora, ntirihanagurwa na rimwe.",
            "Niba porogaramu itangira na gato, cyangwa ipaji iri ubusa, ako ni akazi ka JENESIS Umuyoboro & Kubungabunga.",
          ]
        },
        credits: {
          title: "Uwakoze JENESIS",
          purpose: "Kumenya uwo wabaza kuri porogaramu.",
          where: "Iki gice kiri ku musozo wa buri gafasha ka JENESIS.",
          steps: [
            "JENESIS yakozwe kandi itezwa imbere na KAYIGANWA JACQUES.",
          ],
          expected: "Uzi uwo porogaramu ari we n'uyiteza imbere.",
          notes: [
            "Ubu bufasha busobanura porogaramu uko iri. Busobanura gusa ibikorwa bihari muri JENESIS.",
          ]
        },
      }
    },
  },
  admin: {
    en: {
      guideTitle: "How to use JENESIS Accounting & Business",
      guideIntro: "A short guide to keeping the books: making entries, recording purchases, running the reports, and deciding what each person is allowed to do.",
      closingNote: "Every entry you post is balanced before it is accepted, so the reports always agree with the books.",
      sections: {
        admin_dashboard: {
          title: "The dashboard",
          purpose: "See the state of the business at a glance before going into the detail.",
          where: "Dashboard in the left column of JENESIS Accounting & Business (the blue application).",
          steps: [
            "Open the Dashboard to see sales, purchases, what customers owe, what you owe suppliers, and the profit so far.",
            "Use the date range at the top to look at a different period.",
            "Open any figure to go to the records behind it.",
          ],
          expected: "You can see how the business is doing and jump straight into anything that looks wrong.",
          notes: [
            "Every figure is calculated from the accounting entries, so it agrees with the reports to the penny.",
            "The dashboard shows the company you are working in. Change company at the top left if you look after more than one.",
          ]
        },
        admin_accounting: {
          title: "Accounting operations",
          purpose: "Make entries in the books: journals, adjustments and the corrections that keep them straight.",
          where: "Accounting in the left column.",
          steps: [
            "Open the chart of accounts to see every account and its balance.",
            "To make an entry by hand, open a new journal entry: choose the accounts, then the debits and the credits.",
            "Check that the debits and the credits are equal before you post — the program will refuse an entry that does not balance.",
            "To reduce a side rather than increase it, write the amount as a negative; it is recorded on the opposite side, which is what a correction is.",
          ],
          expected: "The entry is posted and both the trial balance and the reports pick it up immediately.",
          notes: [
            "An entry that does not balance cannot be posted. That rule is what keeps the books correct.",
            "Amounts can be decimals, and a correction is a negative on the side being reduced.",
            "Entries made by a sale, a purchase or a payment also appear here; they are not separate books.",
          ]
        },
        admin_purchases: {
          title: "Purchases and supplier bills",
          purpose: "Record what you buy and what you owe, and keep the stock and the accounts in step.",
          where: "Purchases in the left column.",
          steps: [
            "Record a bill from a supplier: the supplier, the date, then what you bought and at what price.",
            "If the goods have arrived, receive them so the stock goes up.",
            "Record the payment when you pay the supplier; what you owe them falls.",
            "To send goods back, raise a purchase return against the bill.",
          ],
          expected: "The purchase, the stock and what you owe are all up to date, and the expense is in the accounts.",
          notes: [
            "Quantities can be decimals, so buying 2.5 kg is recorded as 2.5.",
            "To correct a bill you have already recorded, raise a return or a credit note rather than changing the original.",
            "A received quantity cannot be negative; use a purchase return, which records why.",
          ]
        },
        admin_parties: {
          title: "Customers and suppliers",
          purpose: "Keep the people you trade with, and know exactly who owes what.",
          where: "Customers and Suppliers in the left column.",
          steps: [
            "Open Customers to see each customer and what they owe; open Suppliers for what you owe.",
            "Add or edit a record with the name, the contact details and, where you have it, the tax number.",
            "Print a statement for one of them to show what is outstanding.",
          ],
          expected: "The balances agree with the accounts, because both come from the same entries.",
          notes: [
            "A balance rises when you sell or buy on account, and falls when payment is recorded.",
            "Deleting a customer who has history is not allowed; the record is closed instead so the accounts stay whole.",
          ]
        },
        admin_taxes: {
          title: "Taxes and VAT",
          purpose: "Charge the right tax, and report it correctly.",
          where: "Settings → Taxes, and the tax column on any sale or purchase.",
          steps: [
            "Set up each tax rate once: the name and the percentage.",
            "The rate is applied to a line when you record a sale or a purchase.",
            "Prices can include tax or exclude it; the company setting decides, and it is set in Settings → Company.",
            "Run the VAT report to see what you have collected and what you have paid.",
          ],
          expected: "Tax is charged on each line at the rate you set, and the VAT report agrees with the accounts.",
          notes: [
            "A tax rate that is no longer used is switched off rather than deleted, so old documents stay correct.",
            "The rate is stored on each line at the time of the sale, so changing a rate later does not rewrite history.",
          ]
        },
        admin_reports: {
          title: "Financial reports",
          purpose: "Produce the figures the business and the tax office need.",
          where: "Reports in the left column.",
          steps: [
            "Choose the report: General Ledger, Journal Entries, Trial Balance, Profit and Loss, Balance Sheet, Cash Flow, Aged Receivables, Aged Payables, VAT, or Inventory Valuation.",
            "Set the date range you want.",
            "Read it on screen, print it, or export it.",
          ],
          expected: "The report agrees with the accounts, because it is produced from the same entries.",
          notes: [
            "Every report handles negative and decimal amounts, so a refund or a fractional quantity shows as it was recorded.",
            "The Trial Balance and the Balance Sheet must balance. If one does not, there is an entry to find, not a report to doubt.",
          ]
        },
        admin_records: {
          title: "Accounting records",
          purpose: "Find any entry again, and see who made it and when.",
          where: "Accounting → the list of entries, and Settings → Audit log.",
          steps: [
            "Search the list of entries by date, by account, or by the reference on the document.",
            "Open an entry to see both sides of it and the document that produced it.",
            "The audit log shows who did what and when.",
          ],
          expected: "Any figure in any report can be traced back to the entry that produced it.",
          notes: [
            "Entries are never erased. A mistake is corrected with a reversing entry, so the history stays complete.",
            "Each entry records the user who posted it.",
          ]
        },
        admin_companies: {
          title: "Multi-company management",
          purpose: "Create, switch between, archive, restore and safely delete separate companies inside the same JENESIS database without mixing their books, customers, inventory or numbering.",
          where: "Header company switcher (to switch companies) and Settings → Company Management (or JENESIS Settings & Access Point → Company).",
          steps: [
            "Open Settings → Company Management and click Create Company to register a new business with its own name, code, base currency, tax configuration and isolated Chart of Accounts.",
            "Use the company selector in the top bar at any time to switch your active session between companies you are permitted to access.",
            "Edit company details (legal name, address, tax ID, email, phone, fiscal year) directly in the Company tab.",
            "Archive an inactive company to hide it from daily work while keeping its full history, or restore an archived company back to active status.",
            "To permanently delete a company (Administrator only), confirm with your current password, the company code and typing DELETE; JENESIS automatically writes a verified safety backup before deletion.",
          ],
          expected: "Each company keeps completely isolated accounts, invoices, bills, warehouses, currencies, exchange rates, printing profiles and reports inside one database.",
          notes: [
            "Switching companies updates all screens and financial reports immediately to reflect only the selected company.",
            "The currently active last remaining company cannot be deleted without first ensuring business continuity.",
          ]
        },
        admin_currencies: {
          title: "Multi-currency, exchange rates and FX revaluation",
          purpose: "Configure the company's base currency, activate foreign currencies from the ISO 4217 catalog, record dated exchange rates, settle multi-currency documents and run period-end FX revaluation.",
          where: "Settings → Currencies & Exchange Rates (setup), Sales/Purchases/Banking (foreign-currency transactions) and Accounting → FX Revaluation.",
          steps: [
            "Open Settings → Currencies to review the company base currency and activate additional ISO 4217 currencies (including zero-decimal currencies such as XAF/FCFA, RWF and JPY as well as 2-decimal currencies like USD and EUR).",
            "Change the company base currency only before posted accounting transactions exist; once posted entries exist, JENESIS locks base currency changes to protect historical ledger integrity.",
            "Record dated exchange rates between foreign currencies and the base currency; inactive rates can be deactivated without breaking historical documents.",
            "Create foreign-currency sales invoices, supplier bills and payments: JENESIS converts amounts at the active rate and posts realized FX gain or loss automatically when payment settles at a different rate.",
            "At period end, run FX Revaluation to revalue open foreign-currency receivables, payables and bank balances at closing rates and post balanced unrealized FX gain/loss journal entries.",
          ],
          expected: "All amounts format according to each currency's true decimal precision, realized FX gains/losses post automatically at settlement, and period-end revaluations balance the ledger.",
          notes: [
            "Zero-decimal currencies (such as XAF and RWF) round and display to whole numbers everywhere — screens, invoices, receipts and financial reports.",
            "Managing currencies and rates requires fx:write permission; running period-end FX revaluation requires fx:revalue permission.",
          ]
        },
        admin_backup: {
          title: "Backup, dry-run inspection and disaster recovery",
          purpose: "Export complete SHA-256 verified Format v3 company backups covering all 44 company tables, inspect backup files before restoring, and recover safely without disrupting other companies.",
          where: "Settings → Backup & Restoration (logical company backups) and JENESIS Network & Maintenance → Backups (full SQLite database snapshots).",
          steps: [
            "Open Settings → Backup & Restoration to view the configured safety backup folder and click Download Full Backup (.json) to export a Format v3 backup covering all 44 company tables (accounting, currencies, FX revaluations, sales, purchases, goods receipts, banking, cash sessions, multi-warehouse stock, FIFO layers, printing profiles, logos and document templates).",
            "To restore, choose a .json backup file (Format v3 or a legacy JENESIS 1.0.3 Format v2 file). JENESIS automatically runs a read-only Dry-Run Inspection showing checksum validity, format version, company match, export date, table counts and record breakdown.",
            "Review any compatibility notice (for Format v2 files, existing v10 currencies, warehouses and printing assets are preserved automatically).",
            "Confirm restoration by entering your current Administrator password and typing RESTORE. JENESIS first creates a transaction-safe VACUUM INTO safety copy verified with PRAGMA integrity_check in the configured backup folder, then restores the company atomically in one transaction.",
          ],
          expected: "All company records return to the exact backed-up state with balanced Trial Balance and Balance Sheet and zero foreign-key errors; active sessions on the restored company sign out automatically while users on unrelated companies remain unaffected.",
          notes: [
            "Logical backups never contain or overwrite user accounts, password hashes, sessions, user permissions, app access or audit logs.",
            "Restoring Company A never alters Company B in a multi-company database. If any consistency check fails, the entire restore rolls back cleanly and nothing changes.",
          ]
        },
        admin_permissions: {
          title: "Users, roles and permissions",
          purpose: "Let each person do their job and nothing more, and know who did what.",
          where: "Settings → Users. Only an administrator can open it.",
          steps: [
            "Add a user with a name and a starting password; they change it when they first sign in.",
            "Give them a role — Administrator, Accountant, Sales, Purchases, or Inventory — which decides what they can see and do.",
            "Switch a user off when they leave rather than deleting them.",
          ],
          expected: "Each person sees the screens their work needs, and every action is recorded against their name.",
          notes: [
            "Permissions are enforced by the program as well as by the menus, so hiding a button is not the only protection.",
            "Give the smallest role that lets someone do their job.",
          ]
        },
        admin_functions: {
          title: "Administrator functions, printing profiles and startup mode",
          purpose: "Handle Administrator-level configuration including startup database selection, LAN sharing, independent printing profiles, document customization, record lifecycle protection and backup policy.",
          where: "Startup Database Selector (before sign-in), Settings inside JENESIS Accounting & Business, and JENESIS Settings & Access Point.",
          steps: [
            "On launch, choose between Local / Host Database mode (opening a local company database and optionally sharing it over LAN via HTTPS/TLS) or Network Client mode (connecting to a JENESIS Host computer).",
            "Configure independent printing profiles, company logos and customized invoice/statement/receipt templates under Settings → Printing.",
            "Use Record Lifecycle controls (Deactivate / Reactivate) to retire customers, suppliers, products, accounts or rates with transaction history; JENESIS blocks deletion of any record referenced by posted history.",
            "Run regular Format v3 backups and verify full SQLite snapshots in JENESIS Network & Maintenance, keeping copies on external media.",
          ],
          expected: "The installation operates reliably on one computer or over a secure office LAN, with protected historical records and verified recovery copies.",
          notes: [
            "Calculator (Ctrl+Shift+C) and LAN Messenger (Ctrl+Shift+M) are available in JENESIS Accounting & Business.",
            "Changing a user's role, password or application access revokes their active session immediately so new rules take effect right away.",
          ]
        },
        admin_shortcuts: {
          title: "Keyboard shortcuts",
          purpose: "Move around the books without reaching for the mouse.",
          where: "Anywhere in JENESIS Accounting & Business. Press F1 for the full list.",
          steps: [
            "F1 — open this guide.",
            "Ctrl+Shift+L — the general ledger.",
            "Ctrl+Shift+T — transfers.",
            "Ctrl+Shift+K — the calculator.",
            "Ctrl+Shift+M — the Messenger.",
            "Alt+T — change the light or dark appearance.",
            "Alt+L — change the language.",
          ],
          expected: "The screen you asked for opens straight away.",
          notes: [
            "Shortcuts stay out of the way while you are typing.",
            "A shortcut only works if your role allows what it does.",
          ]
        },
        credits: {
          title: "Who made JENESIS",
          purpose: "Know who to contact about the program.",
          where: "This section appears at the end of every JENESIS guide.",
          steps: [
            "JENESIS is created and developed by KAYIGANWA JACQUES.",
          ],
          expected: "You know who the program belongs to and who develops it.",
          notes: [
            "This guide documents the program as it is. It describes only features that exist in JENESIS.",
          ]
        },
      }
    },
    fr: {
      guideTitle: "Comment utiliser JENESIS Comptabilité & Gestion",
      guideIntro: "Un guide court pour tenir les comptes : passer des écritures, enregistrer des achats, produire les rapports, et décider ce que chacun a le droit de faire.",
      closingNote: "Chaque écriture que vous validez est équilibrée avant d'être acceptée, afin que les rapports correspondent toujours aux livres.",
      sections: {
        admin_dashboard: {
          title: "Le tableau de bord",
          purpose: "Voir l'état de l'entreprise d'un coup d'œil avant d'entrer dans le détail.",
          where: "Tableau de bord dans la colonne de gauche de JENESIS Comptabilité & Gestion (l'application bleue).",
          steps: [
            "Ouvrez le tableau de bord pour voir les ventes, les achats, ce que les clients doivent, ce que vous devez aux fournisseurs et le bénéfice à ce jour.",
            "Utilisez la période en haut pour regarder un autre intervalle.",
            "Ouvrez un chiffre pour aller aux écritures qui le composent.",
          ],
          expected: "Vous voyez comment va l'entreprise et pouvez aller droit sur ce qui semble faux.",
          notes: [
            "Chaque chiffre est calculé à partir des écritures comptables : il correspond donc aux rapports au centime près.",
            "Le tableau de bord montre l'entreprise dans laquelle vous travaillez. Changez d'entreprise en haut à gauche si vous en gérez plusieurs.",
          ]
        },
        admin_accounting: {
          title: "Les opérations comptables",
          purpose: "Passer des écritures : journaux, ajustements et corrections qui tiennent les comptes droits.",
          where: "Comptabilité dans la colonne de gauche.",
          steps: [
            "Ouvrez le plan comptable pour voir chaque compte et son solde.",
            "Pour passer une écriture à la main, ouvrez une nouvelle écriture de journal : choisissez les comptes, puis les débits et les crédits.",
            "Vérifiez que les débits et les crédits sont égaux avant de valider — le programme refuse une écriture qui n'est pas équilibrée.",
            "Pour réduire un côté plutôt que l'augmenter, écrivez le montant en négatif : il est enregistré du côté opposé, c'est cela une correction.",
          ],
          expected: "L'écriture est validée, et la balance comme les rapports la reprennent immédiatement.",
          notes: [
            "Une écriture qui n'est pas équilibrée ne peut pas être validée. C'est cette règle qui garde les comptes justes.",
            "Les montants peuvent être décimaux, et une correction est un négatif du côté à réduire.",
            "Les écritures issues d'une vente, d'un achat ou d'un paiement apparaissent aussi ici ; ce ne sont pas des livres séparés.",
          ]
        },
        admin_purchases: {
          title: "Les achats et les factures fournisseurs",
          purpose: "Enregistrer ce que vous achetez et ce que vous devez, et garder le stock et la comptabilité au même rythme.",
          where: "Achats dans la colonne de gauche.",
          steps: [
            "Enregistrez une facture d'un fournisseur : le fournisseur, la date, puis ce que vous avez acheté et à quel prix.",
            "Si les marchandises sont arrivées, réceptionnez-les pour que le stock monte.",
            "Enregistrez le paiement quand vous payez le fournisseur ; ce que vous lui devez baisse.",
            "Pour renvoyer des marchandises, créez un retour d'achat sur la facture.",
          ],
          expected: "L'achat, le stock et ce que vous devez sont à jour, et la charge est dans la comptabilité.",
          notes: [
            "Les quantités peuvent être décimales : acheter 2,5 kg s'enregistre 2,5.",
            "Pour corriger une facture déjà enregistrée, créez un retour ou un avoir plutôt que de modifier l'original.",
            "Une quantité réceptionnée ne peut pas être négative ; utilisez un retour d'achat, qui enregistre pourquoi.",
          ]
        },
        admin_parties: {
          title: "Les clients et les fournisseurs",
          purpose: "Tenir à jour les personnes avec qui vous travaillez, et savoir exactement qui doit quoi.",
          where: "Clients et Fournisseurs dans la colonne de gauche.",
          steps: [
            "Ouvrez Clients pour voir chaque client et ce qu'il doit ; ouvrez Fournisseurs pour ce que vous devez.",
            "Ajoutez ou modifiez une fiche avec le nom, les coordonnées et, si vous l'avez, le numéro fiscal.",
            "Imprimez un relevé pour montrer ce qui reste dû.",
          ],
          expected: "Les soldes correspondent à la comptabilité, car les deux viennent des mêmes écritures.",
          notes: [
            "Un solde augmente quand vous vendez ou achetez à crédit, et baisse quand le paiement est enregistré.",
            "Supprimer un client qui a un historique n'est pas autorisé ; la fiche est clôturée à la place, pour que les comptes restent complets.",
          ]
        },
        admin_taxes: {
          title: "Les taxes et la TVA",
          purpose: "Facturer la bonne taxe et la déclarer correctement.",
          where: "Paramètres → Taxes, et la colonne taxe sur toute vente ou tout achat.",
          steps: [
            "Créez chaque taux de taxe une fois : le nom et le pourcentage.",
            "Le taux s'applique à une ligne quand vous enregistrez une vente ou un achat.",
            "Les prix peuvent inclure la taxe ou non ; le réglage de l'entreprise en décide, il se fait dans Paramètres → Entreprise.",
            "Lancez le rapport de TVA pour voir ce que vous avez collecté et ce que vous avez payé.",
          ],
          expected: "La taxe est facturée sur chaque ligne au taux défini, et le rapport de TVA correspond à la comptabilité.",
          notes: [
            "Un taux qui n'est plus utilisé est désactivé plutôt que supprimé, pour que les anciens documents restent justes.",
            "Le taux est enregistré sur chaque ligne au moment de la vente : changer un taux plus tard ne réécrit pas l'historique.",
          ]
        },
        admin_reports: {
          title: "Les rapports financiers",
          purpose: "Produire les chiffres dont l'entreprise et l'administration fiscale ont besoin.",
          where: "Rapports dans la colonne de gauche.",
          steps: [
            "Choisissez le rapport : Grand Livre, Journal, Balance, Compte de résultat, Bilan, Flux de trésorerie, Balance âgée clients, Balance âgée fournisseurs, TVA, ou Valorisation du stock.",
            "Définissez la période voulue.",
            "Lisez-le à l'écran, imprimez-le ou exportez-le.",
          ],
          expected: "Le rapport correspond à la comptabilité, car il est produit à partir des mêmes écritures.",
          notes: [
            "Chaque rapport traite les montants négatifs et décimaux : un remboursement ou une quantité fractionnaire s'affiche tel qu'il a été enregistré.",
            "La Balance et le Bilan doivent être équilibrés. Si ce n'est pas le cas, c'est une écriture à trouver, pas un rapport à mettre en doute.",
          ]
        },
        admin_records: {
          title: "Les écritures comptables",
          purpose: "Retrouver n'importe quelle écriture, et voir qui l'a faite et quand.",
          where: "Comptabilité → la liste des écritures, et Paramètres → Journal d'audit.",
          steps: [
            "Cherchez dans la liste des écritures par date, par compte, ou par la référence du document.",
            "Ouvrez une écriture pour voir ses deux côtés et le document qui l'a produite.",
            "Le journal d'audit montre qui a fait quoi et quand.",
          ],
          expected: "Tout chiffre de tout rapport peut être retracé jusqu'à l'écriture qui l'a produit.",
          notes: [
            "Les écritures ne sont jamais effacées. Une erreur se corrige par une écriture inverse, l'historique reste donc complet.",
            "Chaque écriture porte le nom de l'utilisateur qui l'a validée.",
          ]
        },
        admin_companies: {
          title: "Gestion multi-entreprises",
          purpose: "Créer, changer, archiver, restaurer et supprimer en toute sécurité plusieurs entreprises distinctes dans la même base JENESIS sans mélanger leurs livres, clients, stocks ou numérotations.",
          where: "Le sélecteur d’entreprise dans l’en-tête et Paramètres → Gestion des entreprises (ou JENESIS Paramètres & Point d’accès → Entreprise).",
          steps: [
            "Ouvrez Paramètres → Gestion des entreprises puis cliquez sur Créer une entreprise pour enregistrer une nouvelle société avec son nom, son code, sa devise de base, ses taxes et son plan comptable isolé.",
            "Utilisez le sélecteur d’entreprise dans la barre supérieure pour basculer à tout moment entre les entreprises auxquelles vous avez accès.",
            "Modifiez les informations légales (raison sociale, adresse, numéro fiscal, courriel, téléphone, exercice) dans l’onglet Entreprise.",
            "Archivez une entreprise inactive pour la masquer au quotidien tout en conservant son historique complet, ou restaurez-la vers le statut actif.",
            "Pour supprimer définitivement une entreprise (Administrateur uniquement), confirmez avec votre mot de passe, le code de l’entreprise et le mot DELETE ; JENESIS crée automatiquement une copie de sécurité vérifiée avant suppression.",
          ],
          expected: "Chaque entreprise conserve des comptes, factures, achats, entrepôts, devises, taux de change, profils d’impression et rapports entièrement séparés dans une seule base.",
          notes: [
            "Le changement d’entreprise actualise immédiatement tous les écrans et états financiers pour l’entreprise sélectionnée uniquement.",
            "L’unique entreprise active restante ne peut pas être supprimée sans garantir la continuité.",
          ]
        },
        admin_currencies: {
          title: "Multi-devises, taux de change et réévaluation FX",
          purpose: "Configurer la devise de base, activer des devises étrangères du catalogue ISO 4217, saisir des taux de change datés, régler les pièces en devises et lancer la réévaluation FX de fin de période.",
          where: "Paramètres → Devises et taux de change (configuration), Ventes/Achats/Banque (opérations en devises) et Comptabilité → Réévaluation FX.",
          steps: [
            "Ouvrez Paramètres → Devises pour consulter la devise de base et activer d’autres devises ISO 4217 (y compris des devises sans décimales telles que XAF/FCFA, RWF et JPY ainsi que USD ou EUR).",
            "Modifiez la devise de base uniquement avant toute écriture comptable validée ; dès qu’une écriture est validée, JENESIS verrouille la devise de base pour préserver l’intégrité historique.",
            "Enregistrez des taux de change datés entre les devises étrangères et la devise de base ; désactivez les anciens taux sans altérer les pièces passées.",
            "Établissez des factures clients, factures fournisseurs et règlements en devises : JENESIS convertit au taux en vigueur et comptabilise automatiquement les écarts de change réalisés lors du règlement.",
            "En fin de période, exécutez la Réévaluation FX pour réévaluer les créances, dettes et soldes bancaires ouverts en devises au cours de clôture et passer des écritures équilibrées de gains ou pertes latents.",
          ],
          expected: "Tous les montants respectent la précision décimale réelle de chaque devise, les gains/pertes réalisés sont comptabilisés automatiquement et la réévaluation de clôture équilibre le grand livre.",
          notes: [
            "Les devises sans décimales (comme XAF et RWF) s’arrondissent et s’affichent en nombres entiers partout : écrans, factures, reçus et rapports.",
            "La gestion des devises et taux requiert la permission fx:write ; la réévaluation FX de fin de période requiert fx:revalue.",
          ]
        },
        admin_backup: {
          title: "Sauvegarde, inspection préalable et reprise après sinistre",
          purpose: "Exporter des sauvegardes d’entreprise Format v3 vérifiées par empreinte SHA-256 couvrant les 44 tables, inspecter un fichier avant restauration et restaurer sans perturber les autres entreprises.",
          where: "Paramètres → Sauvegarde et restauration (sauvegardes logiques) et JENESIS Réseau & Maintenance → Sauvegardes (instantanés SQLite complets).",
          steps: [
            "Ouvrez Paramètres → Sauvegarde et restauration pour voir le dossier de copies de sécurité configuré puis cliquez sur Télécharger la sauvegarde complète (.json) afin d’exporter un fichier Format v3 couvrant les 44 tables de l’entreprise (comptabilité, devises, réévaluations FX, ventes, achats, réceptions, banque, sessions de caisse, stocks multi-entrepôts, couches FIFO, profils d’impression, logos et modèles).",
            "Pour restaurer, choisissez un fichier .json (Format v3 ou sauvegarde héritée JENESIS 1.0.3 Format v2). JENESIS lance automatiquement une inspection préalable en lecture seule affichant la validité SHA-256, le format, la correspondance d’entreprise, la date d’export et le nombre d’enregistrements.",
            "Consultez l’éventuel avertissement de compatibilité (pour les fichiers Format v2, les devises, entrepôts et modèles d’impression v10 existants sont préservés automatiquement).",
            "Confirmez avec votre mot de passe Administrateur actuel et le mot RESTORE en majuscules. JENESIS crée d’abord une copie de sécurité VACUUM INTO vérifiée par PRAGMA integrity_check dans le dossier configuré, puis restaure l’entreprise en une transaction atomique.",
          ],
          expected: "Toutes les données de l’entreprise reviennent à leur état exact avec balance et bilan équilibrés et zéro erreur de clé étrangère ; les sessions actives de cette entreprise sont déconnectées tandis que les autres entreprises restent intactes.",
          notes: [
            "Les sauvegardes logiques n’incluent ni n’écrasent jamais les comptes utilisateurs, mots de passe, sessions, permissions, accès applicatifs ou journaux d’audit.",
            "Restaurer l’Entreprise A ne modifie jamais l’Entreprise B. En cas d’anomalie, la transaction entière est annulée proprement.",
          ]
        },
        admin_permissions: {
          title: "Les utilisateurs, les rôles et les droits",
          purpose: "Permettre à chacun de faire son travail et rien de plus, et savoir qui a fait quoi.",
          where: "Paramètres → Utilisateurs. Seul un administrateur peut l'ouvrir.",
          steps: [
            "Ajoutez un utilisateur avec un nom et un mot de passe provisoire ; il le change à sa première connexion.",
            "Donnez-lui un rôle — Administrateur, Comptable, Ventes, Achats ou Stocks — qui décide ce qu'il voit et ce qu'il peut faire.",
            "Désactivez un utilisateur qui part plutôt que de le supprimer.",
          ],
          expected: "Chacun voit les écrans dont son travail a besoin, et chaque action est enregistrée sous son nom.",
          notes: [
            "Les droits sont appliqués par le programme et pas seulement par les menus : masquer un bouton n'est pas la seule protection.",
            "Donnez le plus petit rôle qui permette à quelqu'un de faire son travail.",
          ]
        },
        admin_functions: {
          title: "Fonctions administrateur, profils d’impression et mode de démarrage",
          purpose: "Assurer les réglages d’administration : choix de base au démarrage, partage réseau LAN, profils d’impression indépendants, personnalisation des documents, cycle de vie des fiches et politique de sauvegarde.",
          where: "Écran de démarrage (avant connexion), Paramètres dans JENESIS Comptabilité & Gestion et JENESIS Paramètres & Point d’accès.",
          steps: [
            "Au démarrage, choisissez le mode Base locale / Hôte (avec partage réseau LAN sécurisé HTTPS/TLS en option) ou le mode Client réseau vers un poste Hôte JENESIS.",
            "Configurez des profils d’impression indépendants, les logos d’entreprise et des modèles personnalisés de factures, relevés et reçus dans Paramètres → Impression.",
            "Utilisez la désactivation / réactivation du cycle de vie des enregistrements pour retirer clients, fournisseurs, articles, comptes ou taux ayant un historique ; JENESIS empêche la suppression des fiches liées à des écritures.",
            "Exportez régulièrement des sauvegardes Format v3 et vérifiez les instantanés SQLite complets dans JENESIS Réseau & Maintenance en conservant des copies hors de l’ordinateur.",
          ],
          expected: "L’installation fonctionne de façon fiable sur un poste seul ou en réseau local sécurisé, avec historique protégé et copies de reprise vérifiées.",
          notes: [
            "La Calculatrice (Ctrl+Maj+C) et la Messagerie locale (Ctrl+Maj+M) sont disponibles dans JENESIS Comptabilité & Gestion.",
            "Toute modification de rôle, de mot de passe ou d’accès révoque immédiatement la session active de l’utilisateur concerné.",
          ]
        },
        admin_shortcuts: {
          title: "Les raccourcis clavier",
          purpose: "Se déplacer dans la comptabilité sans chercher la souris.",
          where: "N'importe où dans JENESIS Comptabilité & Gestion. Appuyez sur F1 pour la liste complète.",
          steps: [
            "F1 — ouvrir ce guide.",
            "Ctrl+Maj+L — le grand livre.",
            "Ctrl+Maj+T — les transferts.",
            "Ctrl+Maj+K — la calculatrice.",
            "Ctrl+Maj+M — le Messenger.",
            "Alt+T — changer l'apparence claire ou sombre.",
            "Alt+L — changer la langue.",
          ],
          expected: "L'écran demandé s'ouvre immédiatement.",
          notes: [
            "Les raccourcis ne se déclenchent pas pendant que vous tapez.",
            "Un raccourci ne fonctionne que si votre rôle permet ce qu'il fait.",
          ]
        },
        credits: {
          title: "Qui a fait JENESIS",
          purpose: "Savoir qui contacter au sujet du programme.",
          where: "Cette section figure à la fin de chaque guide JENESIS.",
          steps: [
            "JENESIS est créé et développé par KAYIGANWA JACQUES.",
          ],
          expected: "Vous savez à qui appartient le programme et qui le développe.",
          notes: [
            "Ce guide documente le programme tel qu'il est. Il ne décrit que des fonctions qui existent dans JENESIS.",
          ]
        },
      }
    },
    rw: {
      guideTitle: "Uburyo bwo gukoresha JENESIS Ibaruramari & Ubucuruzi",
      guideIntro: "Ubufasha bugufi bwo gucunga ibitabo: kwandika inyandiko, kwandika kugura, gukora raporo, no kwemeza ibyo buri muntu yemerewe gukora.",
      closingNote: "Buri nyandiko wemeje iringanizwa mbere yo kwemerwa, kugira ngo raporo zihorana n'ibitabo.",
      sections: {
        admin_dashboard: {
          title: "Imbonerahamwe",
          purpose: "Kureba uko ubucuruzi bumeze mu kanya gato mbere yo kwinjira mu bisobanuro.",
          where: "Imbonerahamwe mu nkingi ibumoso ya JENESIS Ibaruramari & Ubucuruzi (porogaramu y'ubururu).",
          steps: [
            "Fungura Imbonerahamwe kugira ngo urebe igurisha, kugura, ibyo abakiriya barimo, ibyo urimo abatanga ibicuruzwa, n'inyungu kugeza ubu.",
            "Koresha igihe cyo hejuru kugira ngo urebe ikindi gihe.",
            "Fungura umubare uwo ari wo wose kugira ngo ujye ku nyandiko ziwugize.",
          ],
          expected: "Ubona uko ubucuruzi bumeze kandi ushobora kujya ku kintu icyo ari cyo cyose gisa nabi.",
          notes: [
            "Buri mubare ubarwa uvuye ku nyandiko z'ibaruramari, bityo uhuza na raporo ku giceri.",
            "Imbonerahamwe yerekana sosiyete ukoreramo. Hindura sosiyete hejuru ibumoso niba ucunga izirenze imwe.",
          ]
        },
        admin_accounting: {
          title: "Ibikorwa by'ibaruramari",
          purpose: "Kwandika inyandiko mu bitabo: ibitabo, ibyongerwa n'ibikosora bituma ibisigaye birungi.",
          where: "Ibaruramari mu nkingi ibumoso.",
          steps: [
            "Fungura urutonde rw'amakonti kugira ngo urebe buri konti n'ibyo isigaranye.",
            "Kugira ngo wandike inyandiko ukoresheje intoki, fungura inyandiko nshya y'igitabo: hitamo amakonti, hanyuma ibyinjira n'ibisohoka.",
            "Reba ko ibyinjira n'ibisohoka bingana mbere yo kwemeza — porogaramu yanga inyandiko idahwanye.",
            "Kugira ngo ugabanye uruhande aho kurwongera, andika umubare ufite akamenyetso k'ubusa; rwandikwa ku ruhande rundi, icyo ni cyo ikosora.",
          ],
          expected: "Inyandiko iremezwa, kandi imizania na raporo birayifata ako kanya.",
          notes: [
            "Inyandiko idahwanye ntishobora kwemezwa. Iyo tegeko ni ryo rituma ibitabo biba ukuri.",
            "Imibare ishobora kuba iy'ibice, kandi ikosora ni umubare ufite akamenyetso k'ubusa ku ruhande rugabanywa.",
            "Inyandiko ziva ku igurisha, ku kugura cyangwa ku bwishyu nazo zigaragara hano; si ibitabo bitandukanye.",
          ]
        },
        admin_purchases: {
          title: "Kugura n'inyemezabuguzi z'abatanga ibicuruzwa",
          purpose: "Kwandika ibyo ugura n'ibyo urimo, no kugumisha ububiko n'ibaruramari ku ntambwe imwe.",
          where: "Kugura mu nkingi ibumoso.",
          steps: [
            "Andika inyemezabuguzi y'uwaguhaye ibicuruzwa: uwabitanze, itariki, hanyuma ibyo waguze n'igiciro cyabyo.",
            "Niba ibicuruzwa byageze, byakire kugira ngo ububiko buzamuke.",
            "Andika ubwishyu igihe wishyuye uwaguhaye ibicuruzwa; ibyo umurimo biragabanuka.",
            "Kugira ngo usubize ibicuruzwa, kora isubizwa ryo kugura ku nyemezabuguzi.",
          ],
          expected: "Kugura, ububiko n'ibyo urimo biba bigezweho, kandi igihombo kiri mu ibaruramari.",
          notes: [
            "Ingano zishobora kuba iy'ibice: kugura 2.5 kg byandikwa 2.5.",
            "Kugira ngo ukosore inyemezabuguzi wanditse, kora isubizwa cyangwa inyemezabwishyu yo gusubiza aho guhindura iy'umwimerere.",
            "Ingano yakiriwe ntishobora kuba ifite akamenyetso k'ubusa; koresha isubizwa ryo kugura, ryandika impamvu.",
          ]
        },
        admin_parties: {
          title: "Abakiriya n'abatanga ibicuruzwa",
          purpose: "Kugumana abantu ukorana nabo, no kumenya neza ibyo buri wese arimo.",
          where: "Abakiriya n'Abatanga ibicuruzwa mu nkingi ibumoso.",
          steps: [
            "Fungura Abakiriya kugira ngo urebe buri mukiriya n'ibyo arimo; fungura Abatanga ibicuruzwa ku byo urimo.",
            "Ongeraho cyangwa uhindure dosiye ukoresheje izina, uburyo bwo kubabona na nimero y'umusoro niba uyifite.",
            "Capa imenyekanisha kuri umwe muri bo kugira ngo werekane ibisigaye.",
          ],
          expected: "Ibisigaye bihuza n'ibaruramari, kuko byombi biva ku nyandiko zimwe.",
          notes: [
            "Ibisigaye birazamuka iyo ugurishije cyangwa uguze ku ideni, kandi biragabanuka iyo ubwishyu bwanditswe.",
            "Guhanagura umukiriya ufite amateka ntibyemewe; dosiye irafungwa aho, kugira ngo ibaruramari rigume ryuzuye.",
          ]
        },
        admin_taxes: {
          title: "Imisoro na TVA",
          purpose: "Kwishyuza umusoro ukwiye, no kuwutanga neza.",
          where: "Imiterere → Imisoro, n'inkingi y'umusoro ku igurisha cyangwa ku kugura.",
          steps: [
            "Shyiraho buri gipimo cy'umusoro rimwe: izina n'ijanisha.",
            "Igipimo gishyirwa ku murongo iyo wanditse igurisha cyangwa kugura.",
            "Ibiciro bishobora kuba birimo umusoro cyangwa bitawurimo; imiterere ya sosiyete ni yo ibigena, ishyirwa mu Imiterere → Sosiyete.",
            "Koresha raporo ya TVA kugira ngo urebe ibyo wakusanyije n'ibyo wishyuye.",
          ],
          expected: "Umusoro wishyuzwa kuri buri murongo ku gipimo washyizeho, kandi raporo ya TVA ihuza n'ibaruramari.",
          notes: [
            "Igipimo kitagikoreshwa kirahagarikwa aho guhanagurwa, kugira ngo inyandiko za kera zigume ari ukuri.",
            "Igipimo kibikwa kuri buri murongo igihe cyo kugurisha: guhindura igipimo nyuma ntibisubika amateka.",
          ]
        },
        admin_reports: {
          title: "Raporo z'imari",
          purpose: "Gukora imibare ubucuruzi n'ubuyobozi bw'imisoro bakeneye.",
          where: "Raporo mu nkingi ibumoso.",
          steps: [
            "Hitamo raporo: Igitabo rusange, Inyandiko z'igitabo, Imizania, Inyungu n'igihombo, Bilan, Imigendekere y'amafaranga, Imyenda y'abakiriya, Imyenda y'abatanga ibicuruzwa, TVA, cyangwa Igiciro cy'ububiko.",
            "Shyiraho igihe ushaka.",
            "Yisomere kuri ecran, uyicape, cyangwa uyohereze hanze.",
          ],
          expected: "Raporo ihuza n'ibaruramari, kuko ikorwa iva ku nyandiko zimwe.",
          notes: [
            "Buri raporo ikemura imibare ifite akamenyetso k'ubusa n'iy'ibice, bityo isubizwa cyangwa ingano y'igice cyerekana uko cyanditswe.",
            "Imizania na Bilan bigomba guhwana. Niba bitari ko biri, hari inyandiko yo gushaka, atari raporo yo gushidikanya.",
          ]
        },
        admin_records: {
          title: "Inyandiko z'ibaruramari",
          purpose: "Kongera kubona inyandiko iyo ari yo yose, no kumenya uwayikoze n'igihe.",
          where: "Ibaruramari → urutonde rw'inyandiko, na Imiterere → Inyandiko y'igenzura.",
          steps: [
            "Shakisha mu rutonde rw'inyandiko ukoresheje itariki, konti, cyangwa numero y'iranga inyandiko.",
            "Fungura inyandiko kugira ngo urebe impande zombi zayo n'inyandiko yayikoze.",
            "Inyandiko y'igenzura yerekana ukoze iki n'igihe.",
          ],
          expected: "Umubare uwo ari wo wose muri raporo iyo ari yo yose ushobora gukurikiranwa kugeza ku nyandiko yawukoze.",
          notes: [
            "Inyandiko ntizihanagurwa na rimwe. Ikosa rikosorwa n'inyandiko ihindura, bityo amateka aguma yuzuye.",
            "Buri nyandiko yandika izina ry'uwakoresheje wayemeje.",
          ]
        },
        admin_companies: {
          title: "Gucunga ibigo byinshi",
          purpose: "Gushinga, guhinduranya, kubika mu bubiko bw’amateka, kugarura no gusiba mu mutekano ibigo bitandukanye muri dosiye imwe y’ububiko bwa JENESIS utavangiye amakuru yabyo.",
          where: "Ihitamo ry’ikigo hejuru n’Amagenamiterere → Gucunga ibigo (cyangwa JENESIS Igenamiterere & Ahantu ho Kwinjirira → Ikigo).",
          steps: [
            "Fungura Amagenamiterere → Gucunga ibigo ukande Gushinga ikigo gishya kugira ngo wandike ikigo gifite izina, kode, amafaranga shingiro, imisoro n’urutonde rwa konti byihariye.",
            "Koresha urutonde rw’ibigo hejuru igihe icyo ari cyo cyose kugira ngo wimukire ku kindi kigo wemerewe gukoreramo.",
            "Hindura umwirondoro w’ikigo (izina, aderesi, nomero y’umusoro, imeri, telefoni, umwaka w’imari) mu gice cy’Ikigo.",
            "Shyira ikigo kidakoreshwa mu bubiko bw’amateka kugira ngo kigume kibitse amateka yacyo yose, cyangwa ukigarure mu bikora.",
            "Kugira ngo usibe burundu ikigo (Umuyobozi gusa), emeza ukoresheje ijambobanga ryawe, kode y’ikigo no kwandika DELETE ; JENESIS ihita ibanza kubika kopi y’umutekano yemejwe mbere yo gusiba.",
          ],
          expected: "Buri kigo kigumana konti, fagitire, ibyaguzwe, ububiko bw’ibicuruzwa, amafaranga, ibipimo by’ivunjisha, imyirondoro y’icapiro na raporo byacyo byigenga.",
          notes: [
            "Guhindura ikigo bihita bivugurura amashusho yose na raporo z’imari bikerekana ikigo cyahiswemo gusa.",
            "Ikigo kimwe rukumbi gisigaye gikora ntigishobora gusibwa utabanje kubungabunga imikorere.",
          ]
        },
        admin_currencies: {
          title: "Amafaranga menshi, ibipimo by’ivunjisha n’isuzuma rya FX",
          purpose: "Kugena ifaranga shingiro ry’ikigo, gufungura andi mafaranga yo ku rutonde rwa ISO 4217, kwandika ibipimo by’ivunjisha bifite itariki, kwishyura mu mafaranga atandukanye no gukora isuzuma rya FX ku musozo w’igihe.",
          where: "Amagenamiterere → Amafaranga n’ivunjisha, Ubucuruzi/Gura/Banki (ibikorwa mu mafaranga y’amahanga) n’Ibaruramari → Isuzuma rya FX.",
          steps: [
            "Fungura Amagenamiterere → Amafaranga urebe ifaranga shingiro hanyuma wongereho andi mafaranga ya ISO 4217 (harimo amafaranga adafite ibice nka XAF/FCFA, RWF na JPY kimwe na USD na EUR).",
            "Hindura ifaranga shingiro gusa mbere y’uko inyandiko z’ibaruramari zishyirwa mu bitabo ; iyo zashyizwemo, JENESIS ifunga iryo hinduka kugira ngo amateka atavangirwa.",
            "Andika ibipimo by’ivunjisha bifite itariki hagati y’amafaranga y’amahanga n’ifaranga shingiro ; ibitakoreshwa birahagarikwa ntibisibwe.",
            "Kora fagitire z’ubucuruzi, iz’abagurisha n’ubwishyu mu mafaranga y’amahanga : JENESIS ivunja ku gipimo gikora ikanashyira mu bitabo inyungu cyangwa igihombo cy’ivunjisha igihe cyo kwishyura.",
            "Ku musozo w’igihe, kora Isuzuma rya FX kugira ngo usuzume imyenda, amafaranga akwiye kwishyurwa n’aya banki yo mu mafaranga y’amahanga ku gipimo cyo gusoza, unashyire mu bitabo inyandiko ziringaniye.",
          ],
          expected: "Imibare yose igaragara ku rugero nyarwo rw’ibice bya buri faranga, inyungu cyangwa igihombo cy’ivunjisha byandikwa ubwabyo kandi ibitabo bikaguma biringaniye.",
          notes: [
            "Amafaranga adafite ibice (nka XAF na RWF) abarwa kandi akagaragara nk’imibare yuzuye hose : ku kirahure, kuri fagitire, ku nyemezabuguzi no muri raporo.",
            "Gucunga amafaranga n’ivunjisha bisaba uburenganzira bwa fx:write ; isuzuma rya FX risaba fx:revalue.",
          ]
        },
        admin_backup: {
          title: "Kubika kopi, gusuzuma mbere no kugarura amakuru",
          purpose: "Gukura kopi z’ikigo zo mu miterere ya Format v3 zemejwe na SHA-256 zirimo imbonerahamwe 44 zose, gusuzuma dosiye mbere yo kugarura no kugarura amakuru utahungabanyije ibindi bigo.",
          where: "Amagenamiterere → Kubika Kopi n’Igarura ry’Amakuru (kopi za JSON) na JENESIS Umuyoboro & Kubungabunga → Ubwirinzi (kopi zose za SQLite).",
          steps: [
            "Fungura Amagenamiterere → Kubika Kopi n’Igarura ry’Amakuru urebe ububiko bwa kopi z’umutekano hanyuma ukande Kura Kopi Yuzuye (.json) kugira ngo ukure kopi ya Format v3 ikubiyemo imbonerahamwe 44 zose z’ikigo (ibaruramari, amafaranga, isuzuma rya FX, ubucuruzi, gura, kwakira ibicuruzwa, banki, isanduku, ububiko bwinshi, FIFO, imyirondoro y’icapiro, ibirango n’imiterere).",
            "Kugira ngo ugarure, hitamo dosiye ya .json (Format v3 cyangwa kopi ya kera ya JENESIS 1.0.3 Format v2). JENESIS ihita ikora isuzuma ry’ibanze ryerekana ko SHA-256 ari nzima, imiterere, ko ikigo gihura, itariki n’umubare w’amakuru.",
            "Soma ubutumwa bw’ibihuza (kuri Format v2, amafaranga, ububiko n’imiterere y’icapiro ya v10 bisanzweho bigumaho).",
            "Emeza ukoresheje ijambobanga ry’Umuyobozi ririho no kwandika RESTORE mu nyuguti nkuru. JENESIS ibanza gukora kopi y’umutekano ya VACUUM INTO yemejwe na PRAGMA integrity_check mu bubiko bwagenwe, ikabona kugarura ikigo mu gikorwa kimwe cyuzuye.",
          ],
          expected: "Amakuru yose y’ikigo agaruka neza uko yari ameze, ibitabo biringaniye kandi nta makosa ya FK ; amasesiyo akora kuri iki kigo arasohoka naho abakorera mu bindi bigo bakomeza akazi nta nkomyi.",
          notes: [
            "Kopi za JSON ntizigera zirimo cyangwa ngo zisimbuze konti z’abakoresha, amagambobanga, amasesiyo, uburenganzira, ububasha kuri porogaramu cyangwa amakuru y’igenzura.",
            "Kugarura Ikigo A ntibihindura na gato Ikigo B. Habaye ikibazo cy’ubuziranenge, igikorwa cyose gihita gisubira inyuma ntihagire ikihinduka.",
          ]
        },
        admin_permissions: {
          title: "Abakoresha, inshingano n'uburenganzira",
          purpose: "Kureka buri muntu agakora akazi ke n'ibindi atarenza, no kumenya uwakoze iki.",
          where: "Imiterere → Abakoresha. Umuyobozi gusa ashobora kuyifungura.",
          steps: [
            "Ongeraho ukoresha afite izina n'ijambo ry'ibanga ry'agateganyo; arihindura ubwa mbere yinjiye.",
            "Muhe inshingano — Umuyobozi, Umubaramari, Igurisha, Kugura cyangwa Ububiko — igena ibyo abona n'ibyo ashobora gukora.",
            "Hagarika ukoresha ugiye aho kumuhanagura.",
          ],
          expected: "Buri muntu abona amapaji akazi ke gakeneye, kandi buri gikorwa cyandikwa ku izina rye.",
          notes: [
            "Uburenganzira bushyirwa mu bikorwa na porogaramu atari gusa na menu: guhisha buto si bwo burinzi bwonyine.",
            "Tanga inshingano ntoya ishoboka ituma umuntu akora akazi ke.",
          ]
        },
        admin_functions: {
          title: "Imirimo y’umuyobozi, imyirondoro y’icapiro n’uburyo bwo gutangira",
          purpose: "Gucunga imikorere yo ku rwego rw’umuyobozi : guhitamo ububiko ku ntangiriro, gusangira ku muyoboro wa LAN, imyirondoro y’icapiro yigenga, imiterere y’inyandiko, kurinda amateka no kubika kopi.",
          where: "Ikirahure cyo gutangira (mbere yo kwinjira), Amagenamiterere muri JENESIS Ibaruramari & Ubucuruzi na JENESIS Igenamiterere & Ahantu ho Kwinjirira.",
          steps: [
            "Ufunguye porogaramu, hitamo uburyo bw’ububiko bwa mudasobwa (Hôte / Local, hamwe no gusangira ku muyoboro binyuze muri HTTPS/TLS) cyangwa uburyo bw’Umukiriya ku muyoboro uhuza na mudasobwa Nyir’ububiko.",
            "Gena imyirondoro y’icapiro yigenga, ibirango by’ikigo n’imiterere yihariye ya fagitire n’inyemezabuguzi muri Amagenamiterere → Icapo.",
            "Koresha guhagarika no kongera gukoresha ku bakiriya, abagurisha, ibicuruzwa, konti cyangwa ibipimo bifite amateka ; JENESIS ibuza gusiba icyo ari cyo cyose gifite inyandiko zakozweho.",
            "Kora kenshi kopi za Format v3 kandi usuzume kopi zose za SQLite muri JENESIS Umuyoboro & Kubungabunga, ubike na kopi hanze ya mudasobwa.",
          ],
          expected: "Sisitemu ikora neza kuri mudasobwa imwe cyangwa ku muyoboro w’ibiro utekanye, amateka arinzwe kandi kopi zo kugarura zemejwe.",
          notes: [
            "Mubarampuzandengo (Ctrl+Shift+C) n’Ubutumwa bw’imbere (Ctrl+Shift+M) biboneka muri JENESIS Ibaruramari & Ubucuruzi.",
            "Guhindura uruhare, ijambobanga cyangwa uburenganzira bw’umukoresha bihita bisohora isesiyo ye irimo gukora.",
          ]
        },
        admin_shortcuts: {
          title: "Inzira ngufi za clavier",
          purpose: "Kugendagenda mu bitabo udashaka imbeba.",
          where: "Ahantu hose muri JENESIS Ibaruramari & Ubucuruzi. Kanda F1 kugira ngo ubone urutonde rwose.",
          steps: [
            "F1 — fungura ubu bufasha.",
            "Ctrl+Maj+L — igitabo rusange.",
            "Ctrl+Maj+T — kohereza.",
            "Ctrl+Maj+K — imashini ibara.",
            "Ctrl+Maj+M — Messenger.",
            "Alt+T — hindura imiterere y'umucyo cyangwa umwijima.",
            "Alt+L — hindura ururimi.",
          ],
          expected: "Ipaji wasabye irakinguka ako kanya.",
          notes: [
            "Inzira ngufi ntizikora igihe urimo wandika.",
            "Inzira ngufi ikora gusa niba inshingano zawe zemera icyo ikora.",
          ]
        },
        credits: {
          title: "Uwakoze JENESIS",
          purpose: "Kumenya uwo wabaza kuri porogaramu.",
          where: "Iki gice kiri ku musozo wa buri gafasha ka JENESIS.",
          steps: [
            "JENESIS yakozwe kandi itezwa imbere na KAYIGANWA JACQUES.",
          ],
          expected: "Uzi uwo porogaramu ari we n'uyiteza imbere.",
          notes: [
            "Ubu bufasha busobanura porogaramu uko iri. Busobanura gusa ibikorwa bihari muri JENESIS.",
          ]
        },
      }
    },
  },
  maintenance: {
    en: {
      guideTitle: "How to use JENESIS Network & Maintenance",
      guideIntro: "A short guide to keeping the JENESIS service running: the network settings, connecting the other computers in the shop, and what to check when one of them cannot reach JENESIS.",
      closingNote: "Everything this application does concerns the service and the network. It never changes the accounts.",
      sections: {
        maint_interface: {
          title: "The Maintenance screen and application boundaries",
          purpose: "Monitor the running JENESIS service, inspect database file status, manage LAN Host/Client connections, configure the backup folder, create and verify SQLite snapshots, and inspect logs.",
          where: "The main window of JENESIS Network & Maintenance (green theme).",
          steps: [
            "Open JENESIS Network & Maintenance and sign in with an account granted Maintenance access.",
            "Review the Service card for application version, uptime, active database file path, file size and configured data/backup folders.",
            "Use the Network section to configure Host LAN HTTPS/TLS access or connect to another JENESIS Host computer on the office network.",
            "Use the Backups, Checks and Logs cards to create/verify database snapshots, run live integrity checks and read service logs.",
          ],
          expected: "Every technical diagnostic and recovery tool is available in one focused screen without exposing business or financial records.",
          notes: [
            "JENESIS Network & Maintenance deliberately contains no accounting, sales, purchasing, customer, supplier, product, inventory, reporting or logical JSON backup restore screens.",
            "Calculator and Messenger are intentionally disabled inside Network & Maintenance; use JENESIS Accounting & Business or JENESIS Seller for internal messaging.",
          ]
        },
        maint_network: {
          title: "Network configuration and secure LAN HTTPS/TLS sharing",
          purpose: "Allow or block other computers on your local office network from reaching this JENESIS Host service over encrypted HTTPS/TLS.",
          where: "The Network section of JENESIS Network & Maintenance and the Startup Host configuration.",
          steps: [
            "Review the Host network status showing local IP addresses, HTTP/HTTPS ports and whether LAN access is currently enabled.",
            "Turn LAN sharing on when this computer acts as the Host for other workstations; JENESIS automatically generates and serves a self-signed TLS certificate and displays its certificate fingerprint.",
            "Share the Host IP address, TLS port and fingerprint with client workstations so they can verify and trust the Host securely.",
            "Turn LAN sharing off whenever this computer should accept local connections only (127.0.0.1).",
          ],
          expected: "Client computers connect over encrypted HTTPS/TLS to the shared Host database, while local-only mode keeps the service unreachable from the network.",
          notes: [
            "Changing LAN network settings requires the network:manage permission.",
            "Ensure your operating system firewall permits the configured JENESIS LAN port on private office networks only.",
          ]
        },
        maint_connect: {
          title: "Connecting computers on the network",
          purpose: "Let the other computers in the shop use the same JENESIS data.",
          where: "The list of computers in JENESIS Network & Maintenance, and the connection settings on the other computer.",
          steps: [
            "Make sure every computer is on the same local network.",
            "On the other computer, open JENESIS and point it at the address and port shown here.",
            "Check the computer appears in the list as reachable.",
          ],
          expected: "The other computer opens JENESIS and works on the same data as this one.",
          notes: [
            "Both computers must be on the same network. A computer on a different network, or off, will not be found.",
            "Finding computers on the network is switched off by default for privacy; turn it on here when you need it.",
          ]
        },
        maint_manage: {
          title: "Managing connections",
          purpose: "See who is connected, and deal with a computer that should not be.",
          where: "The list of computers in JENESIS Network & Maintenance.",
          steps: [
            "The list shows each computer found, whether it is answering, and whether it is connected now.",
            "Press Refresh to look again.",
            "Use the connection controls to allow or refuse a computer.",
          ],
          expected: "You know which computers can reach JENESIS, and you can cut one off.",
          notes: [
            "A computer that has never been checked shows as unknown until you look for it.",
            "A device on the network that is not running JENESIS is listed as such rather than being mistaken for a till.",
          ]
        },
        maint_backups: {
          title: "Backup folder, SQLite snapshots and integrity verification",
          purpose: "Configure the dedicated backup storage directory, create verified full-database SQLite snapshots on demand, verify any existing .db snapshot with PRAGMA integrity_check, and run live database consistency checks.",
          where: "The Backups and Checks cards in JENESIS Network & Maintenance.",
          steps: [
            "Inspect the configured Safety Backup Folder displayed in the Backups card. Administrators with backup:export or company:manage permission can enter a custom writable folder path (kept separate from the active database directory) and click Save.",
            "Click Create a backup copy now to generate a transaction-safe SQLite VACUUM INTO snapshot (.db) inside the configured backup folder; JENESIS automatically checks its integrity before reporting success.",
            "In the listed backup files, click Verify next to any .db snapshot to run a read-only PRAGMA integrity_check and foreign-key check. JENESIS displays Integrity OK (or Integrity issue), schema version, company count and record count inline.",
            "In the Checks card, click Run the database check to run live SQLite PRAGMA integrity_check and foreign-key verification against the active database without interrupting work.",
          ],
          expected: "Full-database .db snapshots are stored in your chosen backup folder, every snapshot can be verified read-only in one click, and corrupt or unreadable files are flagged immediately.",
          notes: [
            "Pre-restore safety copies created during company restoration in Settings are also stored in this same configured backup folder and can be verified here.",
            "For real disaster protection, periodically copy verified .db snapshots from the backup folder onto an external USB drive or secure off-machine storage.",
            "Snapshot verification is strictly read-only and restricted to .db files inside the configured backup folder; logical company JSON restore is performed in JENESIS Settings & Access Point, not here.",
          ]
        },
        maint_troubleshooting: {
          title: "Network troubleshooting",
          purpose: "Work out why a computer cannot reach JENESIS, and fix it.",
          where: "JENESIS Network & Maintenance.",
          steps: [
            "'The other computer cannot connect' — check both are on the same network, that this computer is switched on, and that the port is not blocked by a firewall.",
            "'A computer vanished from the list' — it may be switched off or asleep. Press Refresh to look again.",
            "'It worked yesterday' — the address of this computer may have changed. Check the address shown here matches the one the other computer is using.",
            "'JENESIS will not start' — restart the service from this screen and watch for the message saying it is running.",
            "'A screen is blank' — report it with the start-up log, which this application writes so a failed start can always be explained afterwards.",
          ],
          expected: "You know which of the few usual causes it is, and what to do about it.",
          notes: [
            "Anything you cannot solve here is an accounting question for JENESIS Accounting & Business, not a network one.",
            "The service writes a log. It is the first place to look when something will not start.",
          ]
        },
        maint_settings: {
          title: "Settings",
          purpose: "The handful of settings that belong to the service rather than to the accounts.",
          where: "The settings section of JENESIS Network & Maintenance.",
          steps: [
            "Open the settings section to see what can be changed here.",
            "Change only what you need to, and restart the service afterwards if you are asked to.",
          ],
          expected: "The service runs the way you have set it.",
          notes: [
            "Company details, users, taxes, currencies and printing are set in JENESIS Settings & Access Point, not here.",
            "This application never changes the accounts.",
          ]
        },
        maint_shortcuts: {
          title: "Keyboard shortcuts",
          purpose: "Move around the screen without reaching for the mouse.",
          where: "Anywhere in JENESIS Network & Maintenance. Press F1 for the full list.",
          steps: [
            "F1 — open this guide.",
            "Alt+T — change the light or dark appearance.",
            "Alt+L — change the language.",
          ],
          expected: "The screen you asked for opens straight away.",
          notes: [
            "Shortcuts stay out of the way while you are typing.",
            "There are deliberately few shortcuts here: this application has few screens.",
          ]
        },
        credits: {
          title: "Who made JENESIS",
          purpose: "Know who to contact about the program.",
          where: "This section appears at the end of every JENESIS guide.",
          steps: [
            "JENESIS is created and developed by KAYIGANWA JACQUES.",
          ],
          expected: "You know who the program belongs to and who develops it.",
          notes: [
            "This guide documents the program as it is. It describes only features that exist in JENESIS.",
          ]
        },
      }
    },
    fr: {
      guideTitle: "Comment utiliser JENESIS Réseau & Maintenance",
      guideIntro: "Un guide court pour garder le service JENESIS en marche : les réglages réseau, la connexion des autres ordinateurs de la boutique, et quoi vérifier quand l'un d'eux n'atteint pas JENESIS.",
      closingNote: "Tout ce que fait cette application concerne le service et le réseau. Elle ne modifie jamais les comptes.",
      sections: {
        maint_interface: {
          title: "L’écran Maintenance et le périmètre de l’application",
          purpose: "Surveiller le service JENESIS actif, consulter l’état du fichier de base de données, gérer les connexions réseau Hôte/Client, configurer le dossier de sauvegarde, créer/vérifier des instantanés SQLite et lire les journaux.",
          where: "La fenêtre principale de JENESIS Réseau & Maintenance (thème vert).",
          steps: [
            "Ouvrez JENESIS Réseau & Maintenance et connectez-vous avec un compte autorisé pour Maintenance.",
            "Consultez la carte Service : version de l’application, durée d’activité, chemin et taille de la base active, dossier de données et dossier de sauvegarde.",
            "Utilisez la section Réseau pour activer le partage Hôte HTTPS/TLS sur le réseau local ou relier ce poste à un autre Hôte JENESIS.",
            "Utilisez les cartes Sauvegardes, Contrôles et Journaux pour créer/vérifier les copies SQLite, exécuter le contrôle d’intégrité en direct et consulter les journaux.",
          ],
          expected: "Tous les outils techniques de diagnostic et de reprise sont réunis dans une interface dédiée sans exposer les données commerciales ou comptables.",
          notes: [
            "JENESIS Réseau & Maintenance ne contient volontairement aucun écran de comptabilité, vente, achat, client, fournisseur, produit, stock, rapport ni restauration JSON logique.",
            "La Calculatrice et la Messagerie sont volontairement désactivées dans Réseau & Maintenance.",
          ]
        },
        maint_network: {
          title: "Configuration réseau et partage LAN sécurisé HTTPS/TLS",
          purpose: "Autoriser ou bloquer l’accès des autres ordinateurs du réseau local à ce service Hôte JENESIS via une connexion chiffrée HTTPS/TLS.",
          where: "La section Réseau de JENESIS Réseau & Maintenance et la configuration Hôte au démarrage.",
          steps: [
            "Vérifiez l’état réseau du poste Hôte : adresses IP locales, ports HTTP/HTTPS et état actuel du partage réseau.",
            "Activez le partage LAN lorsque cet ordinateur sert de poste Hôte ; JENESIS génère automatiquement un certificat TLS auto-signé et affiche son empreinte.",
            "Communiquez l’adresse IP, le port TLS et l’empreinte du certificat aux postes clients afin qu’ils valident le poste Hôte de manière fiable.",
            "Désactivez le partage LAN lorsque cet ordinateur doit rester strictement local (127.0.0.1).",
          ],
          expected: "Les postes clients accèdent à la base partagée en HTTPS/TLS chiffré, tandis que le mode local isole totalement le service.",
          notes: [
            "La modification du réseau requiert la permission network:manage.",
            "Autorisez le port LAN JENESIS uniquement sur le pare-feu du réseau privé de l’entreprise.",
          ]
        },
        maint_connect: {
          title: "Connecter les ordinateurs du réseau",
          purpose: "Permettre aux autres ordinateurs de la boutique d'utiliser les mêmes données JENESIS.",
          where: "La liste des ordinateurs dans JENESIS Réseau & Maintenance, et les réglages de connexion sur l'autre ordinateur.",
          steps: [
            "Assurez-vous que chaque ordinateur est sur le même réseau local.",
            "Sur l'autre ordinateur, ouvrez JENESIS et pointez-le vers l'adresse et le port affichés ici.",
            "Vérifiez que l'ordinateur apparaît dans la liste comme joignable.",
          ],
          expected: "L'autre ordinateur ouvre JENESIS et travaille sur les mêmes données que celui-ci.",
          notes: [
            "Les deux ordinateurs doivent être sur le même réseau. Un ordinateur sur un autre réseau, ou éteint, ne sera pas trouvé.",
            "La recherche d'ordinateurs sur le réseau est désactivée par défaut pour la confidentialité ; activez-la ici quand vous en avez besoin.",
          ]
        },
        maint_manage: {
          title: "Gérer les connexions",
          purpose: "Voir qui est connecté, et traiter un ordinateur qui ne devrait pas l'être.",
          where: "La liste des ordinateurs dans JENESIS Réseau & Maintenance.",
          steps: [
            "La liste montre chaque ordinateur trouvé, s'il répond, et s'il est connecté maintenant.",
            "Appuyez sur Actualiser pour chercher à nouveau.",
            "Utilisez les commandes de connexion pour autoriser ou refuser un ordinateur.",
          ],
          expected: "Vous savez quels ordinateurs atteignent JENESIS et vous pouvez en couper un.",
          notes: [
            "Un ordinateur jamais vérifié s'affiche comme inconnu jusqu'à ce que vous le cherchiez.",
            "Un appareil du réseau qui n'exécute pas JENESIS est signalé comme tel plutôt que pris pour une caisse.",
          ]
        },
        maint_backups: {
          title: "Dossier de sauvegarde, instantanés SQLite et vérification d’intégrité",
          purpose: "Configurer le dossier de stockage des copies de sécurité, créer des instantanés SQLite complets à la demande, vérifier chaque fichier .db via PRAGMA integrity_check et lancer le contrôle de la base active.",
          where: "Les cartes Sauvegardes et Contrôles de JENESIS Réseau & Maintenance.",
          steps: [
            "Consultez le dossier de sauvegarde actif affiché dans la carte Sauvegardes. Les administrateurs disposant de backup:export ou company:manage peuvent saisir un dossier personnalisé accessible en écriture et cliquer sur Enregistrer.",
            "Cliquez sur Créer une sauvegarde maintenant pour produire une copie SQLite autonome via VACUUM INTO (.db) dans le dossier configuré ; JENESIS vérifie automatiquement son intégrité.",
            "Dans la liste des copies, cliquez sur Vérifier à côté de n’importe quel fichier .db pour lancer un PRAGMA integrity_check et une vérification de clés étrangères en lecture seule : JENESIS affiche Intégrité OK (ou Problème d’intégrité), la version du schéma et les compteurs.",
            "Dans la carte Contrôles, cliquez sur Lancer la vérification pour exécuter PRAGMA integrity_check et le contrôle des clés étrangères sur la base active.",
          ],
          expected: "Les copies complètes .db résident dans le dossier choisi, se vérifient en un clic sans risque de modification et tout fichier corrompu est détecté immédiatement.",
          notes: [
            "Les copies pré-restauration créées depuis Paramètres sont également enregistrées dans ce dossier configuré et peuvent y être vérifiées.",
            "Copiez régulièrement les fichiers .db vérifiés sur une clé USB ou un stockage externe pour une vraie protection contre la panne matérielle.",
            "La vérification est strictement en lecture seule et limitée aux fichiers .db du dossier configuré ; la restauration logique d’une entreprise s’effectue dans JENESIS Paramètres & Point d’accès.",
          ]
        },
        maint_troubleshooting: {
          title: "Dépannage réseau",
          purpose: "Comprendre pourquoi un ordinateur n'atteint pas JENESIS, et corriger le problème.",
          where: "JENESIS Réseau & Maintenance.",
          steps: [
            "« L'autre ordinateur n'arrive pas à se connecter » — vérifiez que les deux sont sur le même réseau, que cet ordinateur est allumé, et qu'un pare-feu ne bloque pas le port.",
            "« Un ordinateur a disparu de la liste » — il est peut-être éteint ou en veille. Appuyez sur Actualiser pour chercher à nouveau.",
            "« Ça marchait hier » — l'adresse de cet ordinateur a peut-être changé. Vérifiez qu'elle correspond à celle que l'autre ordinateur utilise.",
            "« JENESIS ne démarre pas » — redémarrez le service depuis cet écran et guettez le message disant qu'il tourne.",
            "« Un écran est blanc » — signalez-le avec le journal de démarrage, que cette application écrit pour qu'un échec puisse toujours être expliqué après coup.",
          ],
          expected: "Vous savez laquelle des quelques causes habituelles c'est, et quoi faire.",
          notes: [
            "Ce que vous ne pouvez pas résoudre ici est une question de comptabilité pour JENESIS Comptabilité & Gestion, pas une question de réseau.",
            "Le service écrit un journal. C'est le premier endroit où regarder quand quelque chose ne démarre pas.",
          ]
        },
        maint_settings: {
          title: "Les paramètres",
          purpose: "Les quelques réglages qui appartiennent au service plutôt qu'à la comptabilité.",
          where: "La section paramètres de JENESIS Réseau & Maintenance.",
          steps: [
            "Ouvrez la section paramètres pour voir ce qui peut être changé ici.",
            "Ne changez que ce qui est nécessaire, et redémarrez le service ensuite si on vous le demande.",
          ],
          expected: "Le service fonctionne comme vous l'avez réglé.",
          notes: [
            "Les coordonnées de l'entreprise, les utilisateurs, les taxes, les devises et l'impression se règlent dans JENESIS Paramètres & Point d'accès, pas ici.",
            "Cette application ne modifie jamais la comptabilité.",
          ]
        },
        maint_shortcuts: {
          title: "Les raccourcis clavier",
          purpose: "Se déplacer à l'écran sans chercher la souris.",
          where: "N'importe où dans JENESIS Réseau & Maintenance. Appuyez sur F1 pour la liste complète.",
          steps: [
            "F1 — ouvrir ce guide.",
            "Alt+T — changer l'apparence claire ou sombre.",
            "Alt+L — changer la langue.",
          ],
          expected: "L'écran demandé s'ouvre immédiatement.",
          notes: [
            "Les raccourcis ne se déclenchent pas pendant que vous tapez.",
            "Il y a volontairement peu de raccourcis ici : cette application a peu d'écrans.",
          ]
        },
        credits: {
          title: "Qui a fait JENESIS",
          purpose: "Savoir qui contacter au sujet du programme.",
          where: "Cette section figure à la fin de chaque guide JENESIS.",
          steps: [
            "JENESIS est créé et développé par KAYIGANWA JACQUES.",
          ],
          expected: "Vous savez à qui appartient le programme et qui le développe.",
          notes: [
            "Ce guide documente le programme tel qu'il est. Il ne décrit que des fonctions qui existent dans JENESIS.",
          ]
        },
      }
    },
    rw: {
      guideTitle: "Uburyo bwo gukoresha JENESIS Umuyoboro & Kubungabunga",
      guideIntro: "Ubufasha bugufi bwo kugumisha serivisi ya JENESIS ikora: imiterere ya réseau, guhuza andi mamudasobwa yo mu iduka, n'ibyo kureba iyo imwe muri yo itagera kuri JENESIS.",
      closingNote: "Ibyo iyi porogaramu ikora byose bireba serivisi na réseau. Ntihindura ibaruramari na rimwe.",
      sections: {
        maint_interface: {
          title: "Ikirahure cya Kubungabunga n’imbibi za porogaramu",
          purpose: "Gukurikirana serivisi ya JENESIS irimo gukora, kureba uko dosiye y’ububiko ihagaze, gucunga ihuza ry’umuyoboro, kugena ububiko bwa kopi, gukora no gusuzuma kopi za SQLite no gusoma inyandiko z’imikorere.",
          where: "Idirishya nyamukuru rya JENESIS Umuyoboro & Kubungabunga (ibara ry’icyatsi).",
          steps: [
            "Fungura JENESIS Umuyoboro & Kubungabunga winjire ukoresheje konti ifite uburenganzira bwa Kubungabunga.",
            "Reba ikarita ya Serivisi yereka verisiyo, igihe imaze ikora, inzira n’ingano ya dosiye y’ububiko n’ububiko bwa kopi.",
            "Koresha igice cy’Umuyoboro kugira ngo ufungure gusangira kwa HTTPS/TLS ku muyoboro w’imbere cyangwa uhuze n’indi mudasobwa Nyir’ububiko ya JENESIS.",
            "Koresha amakarita y’Ubwirinzi, Isuzuma n’Inyandiko z’imikorere kugira ngo ukore cyangwa usuzume kopi za SQLite.",
          ],
          expected: "Ibikoresho byose bya tekiniki byo kugenzura no kugarura biri hamwe hatagaragajwe amakuru y’ubucuruzi cyangwa y’ibaruramari.",
          notes: [
            "JENESIS Umuyoboro & Kubungabunga nta gice na kimwe ifite cy’ibaruramari, kugurisha, kugura, abakiriya, abagurisha, ibicuruzwa, ububiko, raporo cyangwa kugarura kopi za JSON.",
            "Mubarampuzandengo n’Ubutumwa ntibikora muri Umuyoboro & Kubungabunga.",
          ]
        },
        maint_network: {
          title: "Igenamiterere ry’umuyoboro no gusangira kuri LAN binyuze muri HTTPS/TLS",
          purpose: "Kwemerera cyangwa guhagarika izindi mudasobwa zo ku muyoboro w’ibiro kugera kuri iyi serivisi Nyir’ububiko ya JENESIS hakoreshejwe umutekano wa HTTPS/TLS.",
          where: "Igice cy’Umuyoboro muri JENESIS Umuyoboro & Kubungabunga n’igenamiterere ryo gutangira.",
          steps: [
            "Reba uko umuyoboro uhagaze : aderesi za IP z’imbere, imiryango ya HTTP/HTTPS n’uko gusangira kuri LAN bihagaze.",
            "Fungura gusangira kuri LAN igihe iyi mudasobwa ikora nk’ububiko rusange ; JENESIS ihita ikora icyemezo cya TLS yikoreye ikanerekana ikimenyetso cyacyo.",
            "Sangiza aderesi ya IP, umuryango wa TLS n’ikimenyetso cy’icyemezo ku zindi mudasobwa zizahuzwa kugira ngo zibyemeze mu mutekano.",
            "Funga gusangira kuri LAN igihe ushaka ko iyi mudasobwa ikora yonyine (127.0.0.1).",
          ],
          expected: "Izindi mudasobwa zihuzwa mu mutekano wa HTTPS/TLS ku bubiko rusange, naho uburyo bw’imbere gusa bukayikingira umuyoboro.",
          notes: [
            "Guhindura amagenamiterere y’umuyoboro bisaba uburenganzira bwa network:manage.",
            "Emerera umuryango wa LAN wa JENESIS mu ruzitiro rw’umutekano ku muyoboro w’imbere w’ibiro gusa.",
          ]
        },
        maint_connect: {
          title: "Guhuza amamudasobwa kuri réseau",
          purpose: "Kureka andi mamudasobwa yo mu iduka agakoresha amakuru amwe ya JENESIS.",
          where: "Urutonde rw'amamudasobwa muri JENESIS Umuyoboro & Kubungabunga, n'imiterere yo guhuza ku yindi mudasobwa.",
          steps: [
            "Menya neza ko buri mudasobwa iri kuri réseau imwe y'aho.",
            "Ku yindi mudasobwa, fungura JENESIS uyiyobore kuri aderesi n'umuryango werekanwe hano.",
            "Reba niba mudasobwa igaragara mu rutonde nk'igerwaho.",
          ],
          expected: "Indi mudasobwa ifungura JENESIS igakora ku makuru amwe n'aya.",
          notes: [
            "Amamudasobwa yombi agomba kuba kuri réseau imwe. Mudasobwa iri ku yindi réseau, cyangwa yazimye, ntizaboneka.",
            "Gushaka amamudasobwa kuri réseau birahagaritswe ku ntangiriro ku bw'ibanga; bikongeje hano igihe ubikeneye.",
          ]
        },
        maint_manage: {
          title: "Gucunga uhuza",
          purpose: "Kureba uwo uhuye, no kugenza mudasobwa itagombye kuba ihujwe.",
          where: "Urutonde rw'amamudasobwa muri JENESIS Umuyoboro & Kubungabunga.",
          steps: [
            "Urutonde rwerekana buri mudasobwa yabonetse, niba isubiza, kandi niba ihujwe ubu.",
            "Kanda Ongera urebe kugira ngo wongere ushake.",
            "Koresha amabwiriza yo guhuza kugira ngo wemere cyangwa wange mudasobwa.",
          ],
          expected: "Uzi amamudasobwa ashobora kugera kuri JENESIS, kandi ushobora guhagarika imwe.",
          notes: [
            "Mudasobwa itigeze isuzumwa yerekana nk'itazwi kugeza uyishatse.",
            "Igikoresho kiri kuri réseau kidakoresha JENESIS cyerekana ko ari cyo aho kugifatwa nk'imashini yo kwishyuriraho.",
          ]
        },
        maint_backups: {
          title: "Ububiko bwa kopi, kopi za SQLite n’isuzuma ry’ubuziranenge",
          purpose: "Guhitamo ububiko bwihariye bwa kopi z’umutekano, gukora kopi zose z’ububiko bwa SQLite igihe ubishakiye, gusuzuma buri dosiye ya .db hakoreshejwe PRAGMA integrity_check no gusuzuma ububiko burimo gukora.",
          where: "Amakarita y’Ubwirinzi n’Isuzuma muri JENESIS Umuyoboro & Kubungabunga.",
          steps: [
            "Reba ububiko bwa kopi z’umutekano bwerekanwa mu ikarita y’Ubwirinzi. Abayobozi bafite uburenganzira bwa backup:export cyangwa company:manage bashobora kwandika inzira nshya ishobora kwandikwamo bagakanda Bika.",
            "Kanda Kora ubwirinzi nonaha kugira ngo ukore kopi yuzuye ya SQLite hakoreshejwe VACUUM INTO (.db) mu bubiko bwagenwe ; JENESIS ibanza kugenzura ubuziranenge bwayo.",
            "Ku rutonde rwa kopi, kanda Suzuma iruhande rwa dosiye ya .db iyo ari yo yose kugira ngo ukore PRAGMA integrity_check n’isuzuma rya FK utahinduye dosiye : JENESIS yerekana Ubuziranenge OK (cyangwa Ikibazo cy’ubuziranenge), verisiyo y’imiterere n’imibare.",
            "Mu ikarita y’Isuzuma, kanda Kora isuzuma ry’ububiko kugira ngo usuzume ububiko burimo gukora udakumiriye akazi.",
          ],
          expected: "Kopi zose za .db zibikwa mu bubiko wahisemo, zisuzumwa mu kanya gato kandi dosiye yangiritse ihita itahurwa.",
          notes: [
            "Kopi z’umutekano zikorwa mbere yo kugarura ikigo muri Igenamiterere nazo zibikwa muri ubu bubiko kandi zishobora gusuzumirwa hano.",
            "Koporora kenshi dosiye za .db zemejwe kuri USB cyangwa ubundi bubiko bwo hanze kugira ngo urinde amakuru igihe mudasobwa yangiritse.",
            "Isuzuma riba gusa mu gusoma no kuri dosiye za .db ziri mu bubiko bwagenwe ; kugarura ikigo hakoreshejwe JSON bikorerwa muri JENESIS Igenamiterere & Ahantu ho Kwinjirira.",
          ]
        },
        maint_troubleshooting: {
          title: "Gukemura ibibazo bya réseau",
          purpose: "Kumenya impamvu mudasobwa itagera kuri JENESIS, no kuyikemura.",
          where: "JENESIS Umuyoboro & Kubungabunga.",
          steps: [
            "« Indi mudasobwa ntishobora guhuza » — reba ko zombi ziri kuri réseau imwe, ko iyi mudasobwa yakongerewe, kandi ko umuryango utabujijwe na pare-feu.",
            "« Mudasobwa yabuze ku rutonde » — ishobora kuba yazimye cyangwa iri mu bitotsi. Kanda Ongera urebe kugira ngo wongere ushake.",
            "« Byakoraga ejo » — aderesi y'iyi mudasobwa ishobora kuba yarahindutse. Reba ko aderesi yerekanwe hano ihuye n'iyo indi mudasobwa ikoresha.",
            "« JENESIS ntitangira » — ongera utangize serivisi uvuye kuri iyi paji urebe ubutumwa buvuga ko irimo gukora.",
            "« Ipaji iri ubusa » — byerekane hamwe n'inyandiko yo gutangira, iyi porogaramu yandika kugira ngo itangira ryananiwe risobanurwe nyuma.",
          ],
          expected: "Uzi impamvu imwe muri nkeya zisanzwe ari yo, n'icyo gukora.",
          notes: [
            "Icyo udashobora gukemura hano ni ikibazo cy'ibaruramari kuri JENESIS Ibaruramari & Ubucuruzi, atari icya réseau.",
            "Serivisi yandika inyandiko. Ni ho ha mbere ho kureba iyo ikintu kitangiye.",
          ]
        },
        maint_settings: {
          title: "Imiterere",
          purpose: "Imimerere mike ibarizwa kuri serivisi aho kuba iy'ibaruramari.",
          where: "Igice cy'imiterere muri JENESIS Umuyoboro & Kubungabunga.",
          steps: [
            "Fungura igice cy'imiterere kugira ngo urebe ibishobora guhinduka hano.",
            "Hindura gusa ibyo ukeneye, kandi wongere utangize serivisi nyuma niba ubisabwe.",
          ],
          expected: "Serivisi ikora uko wayishyizeho.",
          notes: [
            "Amakuru ya sosiyete, abakoresha, imisoro, amafaranga no gucapa bishyirwa muri JENESIS Igenamiterere & Ahantu ho Kwinjirira, atari hano.",
            "Iyi porogaramu ntihindura ibaruramari na rimwe.",
          ]
        },
        maint_shortcuts: {
          title: "Inzira ngufi za clavier",
          purpose: "Kugendagenda kuri paji udashaka imbeba.",
          where: "Ahantu hose muri JENESIS Umuyoboro & Kubungabunga. Kanda F1 kugira ngo ubone urutonde rwose.",
          steps: [
            "F1 — fungura ubu bufasha.",
            "Alt+T — hindura imiterere y'umucyo cyangwa umwijima.",
            "Alt+L — hindura ururimi.",
          ],
          expected: "Ipaji wasabye irakinguka ako kanya.",
          notes: [
            "Inzira ngufi ntizikora igihe urimo wandika.",
            "Hano hari inzira ngufi nke ku bushake: iyi porogaramu ifite amapaji make.",
          ]
        },
        credits: {
          title: "Uwakoze JENESIS",
          purpose: "Kumenya uwo wabaza kuri porogaramu.",
          where: "Iki gice kiri ku musozo wa buri gafasha ka JENESIS.",
          steps: [
            "JENESIS yakozwe kandi itezwa imbere na KAYIGANWA JACQUES.",
          ],
          expected: "Uzi uwo porogaramu ari we n'uyiteza imbere.",
          notes: [
            "Ubu bufasha busobanura porogaramu uko iri. Busobanura gusa ibikorwa bihari muri JENESIS.",
          ]
        },
      }
    },
  },
  settings: {
    en: {
      guideTitle: "How to use JENESIS Settings & Access Point",
      guideIntro: "A short guide to setting JENESIS up: the printers, the shape of a receipt, the language, the light and dark appearance, and the options that shape how the business is recorded.",
      closingNote: "Everything you change here is about how JENESIS behaves. None of it erases what has already been recorded.",
      sections: {
        set_overview: {
          title: "What Settings & Access Point is for (and its boundaries)",
          purpose: "Centralize administration of companies, currencies, taxes, users, 4-app access permissions, independent printing profiles, document templates, language, theme and Format v3 company backups.",
          where: "JENESIS Settings & Access Point (yellow theme) — tabs across the top of the screen.",
          steps: [
            "Open JENESIS Settings & Access Point and sign in as an Administrator (or a user granted Settings & Access Point access).",
            "Switch between tabs for Company, Currencies, Taxes, Users & Access Point, Printing, Appearance, Language and Backup & Restoration.",
            "Every saved configuration change increments the service configuration version so other open JENESIS windows refresh automatically.",
          ],
          expected: "All company, security, currency, printing and backup configuration lives in one dedicated administrative workspace.",
          notes: [
            "JENESIS Settings & Access Point does not record sales, purchases or accounting transactions, cannot browse customer/supplier lists or financial reports, and intentionally excludes Calculator and Messenger.",
            "Permission changes and company switches take effect across all four JENESIS applications immediately.",
          ]
        },
        set_companies: {
          title: "Multi-company setup and lifecycle",
          purpose: "Create new isolated companies, switch the active company, edit legal profile details, archive inactive companies and safely delete obsolete companies.",
          where: "JENESIS Settings & Access Point → Company tab.",
          steps: [
            "Edit the active company's name, address, telephone, email, tax registration number, fiscal year and inventory valuation method, then click Save.",
            "Click Create Company to provision a new company with its own Chart of Accounts, base currency, default warehouse, tax rates and isolated sequences.",
            "Use Archive to retire an unused company while keeping its records intact, or Restore to reactivate an archived company.",
            "Use Permanent Delete (Administrator only) with password re-entry, company code and typed DELETE confirmation; JENESIS creates a verified pre-delete backup automatically before removing the company.",
          ],
          expected: "Multiple legal entities coexist cleanly in one JENESIS database with zero data leakage between companies.",
          notes: [
            "Each company maintains its own independent currencies, exchange rates, printing profiles, company logos and document templates.",
            "Company management requires company:manage permission.",
          ]
        },
        set_currencies: {
          title: "Currencies and exchange rates",
          purpose: "Manage the active company's base currency, enable foreign currencies from the ISO 4217 catalog and maintain dated exchange rates.",
          where: "JENESIS Settings & Access Point → Currencies tab.",
          steps: [
            "Inspect the active company's Base Currency. Before any accounting entries are posted, you can switch the base currency to any ISO 4217 currency (including zero-decimal currencies such as XAF/FCFA, RWF or JPY).",
            "Add foreign currencies you buy or sell in from the built-in ISO 4217 list, or deactivate currencies no longer in use.",
            "Enter dated exchange rates between foreign currencies and the base currency, noting optional rate source and remarks.",
            "Deactivate outdated rates rather than deleting them so historical invoices and reports keep exact audit traceability.",
          ],
          expected: "Every JENESIS application formats amounts with the currency's exact decimal precision and uses the latest effective exchange rate for multi-currency documents.",
          notes: [
            "Once posted accounting entries exist for a company, changing the base currency is permanently locked to preserve ledger integrity.",
            "Period-end unrealized FX revaluation is executed inside JENESIS Accounting & Business.",
          ]
        },
        set_access_point: {
          title: "Users, roles and 4-application Access Point",
          purpose: "Create user accounts, assign one of the six built-in roles, control which of the four JENESIS applications each person can open, and customize granular permissions.",
          where: "JENESIS Settings & Access Point → Users & Access tab.",
          steps: [
            "Add a new user with username, full name, email, role (Administrator, Accountant, Sales, Purchases, Inventory or Manager) and temporary password.",
            "Toggle which of the four JENESIS applications the user may open: JENESIS Seller, JENESIS Accounting & Business, JENESIS Network & Maintenance and JENESIS Settings & Access Point.",
            "Optionally fine-tune individual permissions for the user if their daily duties differ from the role defaults.",
            "Deactivate accounts for staff who leave, or trigger a password reset that requires the user to choose a new strong password at next sign-in.",
          ],
          expected: "Every staff member signs into only the JENESIS applications and actions they are authorized to use, enforced on both the screen and the server.",
          notes: [
            "Server-side application boundaries are always enforced: even an Administrator inside JENESIS Seller cannot reach accounting or backup endpoints.",
            "Updating a user's role, status or app access immediately revokes their active sessions.",
          ]
        },
        set_printers: {
          title: "Printers, independent profiles and company logos",
          purpose: "Configure independent printing profiles and separate company logos for JENESIS Seller, JENESIS Accounting & Business and JENESIS Settings & Access Point.",
          where: "JENESIS Settings & Access Point → Printing tab.",
          steps: [
            "Select the target printing profile (JENESIS Seller, JENESIS Accounting & Business or JENESIS Settings & Access Point). Each profile is stored independently per company.",
            "Choose the system printer (or default browser/OS printer) and select paper size: 58 mm thermal, 80 mm thermal, A4 or custom width.",
            "Upload an independent company logo (PNG, JPEG, WebP or SVG) for the selected profile, or remove it without affecting other profiles.",
            "Adjust copies, font family, font size, line spacing and page margins (top, right, bottom, left), inspect the live preview, print a test receipt and click Save.",
          ],
          expected: "Each application prints cleanly on its own printer, paper width and logo configuration without overwriting another workstation or application profile.",
          notes: [
            "Printing profiles and company logos are included automatically in Format v3 company backups.",
            "Printing always uses a crisp light palette regardless of whether Light Mode or Dark Mode is active on screen.",
          ]
        },
        set_receipts: {
          title: "Receipt layouts and Document Customization Studio",
          purpose: "Choose which fields print on receipts and customize reusable templates for invoices, receipts, quotes, orders and statements.",
          where: "JENESIS Settings & Access Point → Printing tab and Document Customization Studio.",
          steps: [
            "Toggle receipt switches to show or hide the logo, company address, telephone, email, cashier, customer, totals and footer message, and set custom header title and footer text.",
            "Open the Document Customization Studio to create, edit, duplicate or set default templates for Invoices, Receipts, Purchase Orders and Customer Statements.",
            "Customize accent colors, header layout, visible columns, signature/notes blocks and footer notices while reviewing the live document preview.",
            "Save the template so printing across the active company uses your tailored layout immediately.",
          ],
          expected: "Printed receipts and A4 business documents match your company branding and layout standards consistently.",
          notes: [
            "All custom document templates are scoped per company and included in Format v3 backups.",
            "Every toggle and field shown in Printing maps directly to the live receipt and document renderers.",
          ]
        },
        set_backup: {
          title: "Backup export, dry-run inspection and company restore",
          purpose: "Export SHA-256 verified Format v3 company backups (all 44 tables), inspect any backup file before restoring, and restore Format v3 or legacy JENESIS 1.0.3 Format v2 backups safely.",
          where: "JENESIS Settings & Access Point → Backup & Restoration tab.",
          steps: [
            "Review the active Safety Backup Folder displayed on the Export card (configured in JENESIS Network & Maintenance or Startup setup) and click Download Full Backup (.json) to save a Format v3 backup covering all 44 company tables.",
            "To restore, click Choose backup file (.json) and select either a Format v3 backup or a legacy JENESIS 1.0.3 Format v2 (28-table) backup.",
            "Review the automatic Dry-Run Inspection panel: confirm green verification status, SHA-256 checksum validity, target company match, format version, table/row counts and any Format v2 compatibility notice. Invalid, tampered, wrong-company or unbalanced files are rejected immediately and cannot be restored.",
            "Enter your current Administrator password, type RESTORE in capital letters and click Restore backup. JENESIS writes a verified VACUUM INTO safety copy to the configured backup folder first, restores the company in one atomic transaction, and signs out active sessions on the restored company.",
          ],
          expected: "The selected company is restored cleanly with verified ledger balance and foreign-key integrity while unrelated companies and all user credentials remain untouched.",
          notes: [
            "Logical backups never contain or overwrite user accounts, passwords, sessions, user permissions, app access or audit logs.",
            "Only active sessions on the restored company are signed out (including your own Administrator session); colleagues working in unrelated companies stay connected without interruption.",
            "Restore attempts are rate-limited and audited for security.",
          ]
        },
        set_languages: {
          title: "Language",
          purpose: "Use JENESIS in English, French or Kinyarwanda.",
          where: "The language choice at the top of the screen, or press Alt+L.",
          steps: [
            "Click the language at the top of the screen, or press Alt+L to move through the three.",
            "Pick English, Français or Kinyarwanda.",
          ],
          expected: "The whole interface changes language at once, and your choice is remembered.",
          notes: [
            "The language is yours alone: it does not change what other users see on their own computers.",
            "Documents you have already printed stay in the language they were printed in.",
          ]
        },
        set_theme: {
          title: "Light and dark appearance",
          purpose: "Work in bright light or in a dark room without straining your eyes.",
          where: "The appearance control at the top of the screen, or press Alt+T.",
          steps: [
            "Press Alt+T, or click the appearance control, to move between light, dark and following the computer.",
            "Following the computer means JENESIS matches the setting Windows is using.",
          ],
          expected: "The interface changes at once and your choice is remembered.",
          notes: [
            "Each JENESIS application remembers its own appearance, so the till can be light while the back office is dark.",
            "The colours of the four applications never change: Seller is red, Maintenance green, Accounting blue and Settings yellow, in both light and dark.",
          ]
        },
        set_preferences: {
          title: "Preferences",
          purpose: "The choices that are yours and nobody else's.",
          where: "Across the top of the screen and in the Appearance tab.",
          steps: [
            "Language, appearance, your password and your own details are yours alone.",
            "Change your password from your name at the top right when the program asks you to, or when you want to.",
          ],
          expected: "JENESIS looks and reads the way you prefer, and the other users are unaffected.",
          notes: [
            "Your language and appearance follow you, not the computer, so a shared till still feels like yours.",
            "Some settings, like the company details and the taxes, belong to everybody and need an administrator.",
          ]
        },
        set_options: {
          title: "Configuration options overview",
          purpose: "Quick map of every administrative tab in JENESIS Settings & Access Point and how each setting impacts daily work.",
          where: "Top navigation tabs inside JENESIS Settings & Access Point.",
          steps: [
            "Company — create, switch, archive or delete companies and maintain legal profile and fiscal settings.",
            "Currencies — configure base currency, active ISO 4217 currencies and dated exchange rates.",
            "Taxes — maintain sales and purchase tax/VAT rates (deactivating unused rates preserves historical accuracy).",
            "Users & Access — manage the six roles, 4-app access switches and granular permissions.",
            "Printing — configure independent printing profiles, company logos and Document Customization Studio templates.",
            "Appearance & Language — choose Light Mode, Dark Mode or System Default and English, Français or Ikinyarwanda.",
            "Backup & Restoration — export Format v3 backups, run dry-run inspection and execute verified company restores.",
          ],
          expected: "Every configuration area is easy to locate, and saved updates propagate immediately to all open JENESIS applications.",
          notes: [
            "Network sharing, backup storage directory path changes and full-database .db snapshot verification are managed in JENESIS Network & Maintenance.",
            "Inactive tax rates and exchange rates are deactivated rather than deleted so historical invoices remain accurate.",
          ]
        },
        set_troubleshooting: {
          title: "When a setting will not work",
          purpose: "Work out why a change did not take effect.",
          where: "Anywhere in JENESIS Settings & Access Point.",
          steps: [
            "'I cannot open a tab' — it needs an administrator. Ask one, or sign in as one.",
            "'My printer is not in the list' — check it is switched on and installed in Windows. Press Refresh to look again.",
            "'The receipt is cut off' — the paper size does not match the roll. Try 58 mm or 80 mm, and check the preview.",
            "'I saved the layout but the till prints the old way' — the setting belongs to the application you were in. Set it again in the application you print from.",
            "'The language did not change everywhere' — a document already printed keeps the language it was printed in.",
          ],
          expected: "You know why it happened and what to do.",
          notes: [
            "Nothing in Settings deletes the accounts. Even a restore is a deliberate act with a backup behind it.",
          ]
        },
        credits: {
          title: "Who made JENESIS",
          purpose: "Know who to contact about the program.",
          where: "This section appears at the end of every JENESIS guide.",
          steps: [
            "JENESIS is created and developed by KAYIGANWA JACQUES.",
          ],
          expected: "You know who the program belongs to and who develops it.",
          notes: [
            "This guide documents the program as it is. It describes only features that exist in JENESIS.",
          ]
        },
      }
    },
    fr: {
      guideTitle: "Comment utiliser JENESIS Paramètres & Point d'accès",
      guideIntro: "Un guide court pour configurer JENESIS : les imprimantes, la forme d'un reçu, la langue, l'apparence claire ou sombre, et les options qui déterminent comment l'entreprise est enregistrée.",
      closingNote: "Tout ce que vous changez ici concerne le comportement de JENESIS. Rien n'efface ce qui a déjà été enregistré.",
      sections: {
        set_overview: {
          title: "Rôle et périmètre de Paramètres & Point d’accès",
          purpose: "Centraliser l’administration des entreprises, devises, taxes, utilisateurs, accès aux 4 applications, profils d’impression indépendants, modèles de documents, langue, thème et sauvegardes Format v3.",
          where: "JENESIS Paramètres & Point d’accès (thème jaune) — onglets en haut de l’écran.",
          steps: [
            "Ouvrez JENESIS Paramètres & Point d’accès et connectez-vous en tant qu’Administrateur (ou utilisateur autorisé).",
            "Naviguez entre les onglets Entreprise, Devises, Taxes, Utilisateurs et accès, Impression, Apparence, Langue et Sauvegarde et restauration.",
            "Chaque réglage enregistré incrémente la version de configuration afin que les autres fenêtres JENESIS ouvertes s’actualisent automatiquement.",
          ],
          expected: "Toute la configuration administrative, de sécurité, de devises, d’impression et de sauvegarde est réunie dans un seul espace dédié.",
          notes: [
            "JENESIS Paramètres & Point d’accès n’enregistre aucune vente, achat ou écriture comptable, n’affiche pas les listes clients/fournisseurs ni les rapports financiers, et exclut volontairement la Calculatrice et la Messagerie.",
            "Les changements de permissions et d’entreprise s’appliquent immédiatement aux quatre applications JENESIS.",
          ]
        },
        set_companies: {
          title: "Configuration et cycle de vie multi-entreprises",
          purpose: "Créer des entreprises isolées, changer d’entreprise active, modifier le profil légal, archiver une société inactive et supprimer en toute sécurité une société obsolète.",
          where: "JENESIS Paramètres & Point d’accès → onglet Entreprise.",
          steps: [
            "Mettez à jour la raison sociale, l’adresse, le téléphone, le courriel, le numéro fiscal, l’exercice et la méthode de valorisation des stocks, puis cliquez sur Enregistrer.",
            "Cliquez sur Créer une entreprise pour initialiser une nouvelle société avec son plan comptable, sa devise de base, son entrepôt par défaut, ses taxes et ses séquences propres.",
            "Utilisez Archiver pour retirer une entreprise inutilisée tout en conservant son historique, ou Restaurer pour la réactiver.",
            "Utilisez Supprimer définitivement (Administrateur uniquement) avec mot de passe, code d’entreprise et saisie du mot DELETE ; JENESIS crée automatiquement une copie de sécurité vérifiée avant suppression.",
          ],
          expected: "Plusieurs entités juridiques coexistent proprement dans une seule base JENESIS sans aucun mélange de données.",
          notes: [
            "Chaque entreprise possède ses propres devises, taux de change, profils d’impression, logos et modèles de documents.",
            "La gestion des entreprises requiert la permission company:manage.",
          ]
        },
        set_currencies: {
          title: "Devises et taux de change",
          purpose: "Gérer la devise de base de l’entreprise active, activer des devises étrangères du catalogue ISO 4217 et tenir à jour les taux de change datés.",
          where: "JENESIS Paramètres & Point d’accès → onglet Devises.",
          steps: [
            "Consultez la Devise de base active. Avant la validation de la première écriture comptable, vous pouvez choisir n’importe quelle devise ISO 4217 (y compris XAF/FCFA, RWF ou JPY sans décimales).",
            "Ajoutez les devises étrangères utilisées pour vos ventes ou achats depuis le catalogue ISO 4217 intégré, ou désactivez celles devenues inutiles.",
            "Saisissez des taux de change datés entre chaque devise étrangère et la devise de base avec source et remarques facultatives.",
            "Désactivez les anciens taux au lieu de les supprimer afin de conserver la traçabilité exacte des documents historiques.",
          ],
          expected: "Toutes les applications JENESIS formatent les montants selon la précision exacte de chaque devise et appliquent le dernier taux actif.",
          notes: [
            "Dès que des écritures validées existent dans une entreprise, la modification de la devise de base est verrouillée pour protéger l’intégrité comptable.",
            "La réévaluation FX de fin de période s’effectue dans JENESIS Comptabilité & Gestion.",
          ]
        },
        set_access_point: {
          title: "Utilisateurs, rôles et Point d’accès aux 4 applications",
          purpose: "Créer les comptes utilisateurs, attribuer l’un des six rôles intégrés, autoriser ou bloquer chacune des quatre applications JENESIS et ajuster les permissions détaillées.",
          where: "JENESIS Paramètres & Point d’accès → onglet Utilisateurs et accès.",
          steps: [
            "Ajoutez un utilisateur avec identifiant, nom complet, courriel, rôle (Administrateur, Comptable, Ventes, Achats, Inventaire ou Responsable) et mot de passe temporaire.",
            "Cochez les applications JENESIS que cet utilisateur est autorisé à ouvrir : JENESIS Vendeur, JENESIS Comptabilité & Gestion, JENESIS Réseau & Maintenance et JENESIS Paramètres & Point d’accès.",
            "Affinez si nécessaire les permissions individuelles au-delà des valeurs par défaut du rôle.",
            "Désactivez les comptes des collaborateurs sortants ou demandez une réinitialisation obligeant le choix d’un nouveau mot de passe fort à la connexion suivante.",
          ],
          expected: "Chaque utilisateur accède uniquement aux applications et actions autorisées, contrôlées à la fois dans l’interface et côté serveur.",
          notes: [
            "Les limites entre applications sont imposées côté serveur : même un Administrateur dans JENESIS Vendeur ne peut pas accéder aux routes comptables ou de sauvegarde.",
            "Modifier un rôle, un statut ou un accès révoque immédiatement les sessions actives de cet utilisateur.",
          ]
        },
        set_printers: {
          title: "Imprimantes, profils indépendants et logos d’entreprise",
          purpose: "Configurer des profils d’impression indépendants et des logos distincts pour JENESIS Vendeur, JENESIS Comptabilité & Gestion et JENESIS Paramètres & Point d’accès.",
          where: "JENESIS Paramètres & Point d’accès → onglet Impression.",
          steps: [
            "Sélectionnez le profil d’impression cible (JENESIS Vendeur, JENESIS Comptabilité & Gestion ou JENESIS Paramètres & Point d’accès) ; chaque profil est enregistré séparément par entreprise.",
            "Choisissez l’imprimante et le format de papier : thermique 58 mm, thermique 80 mm, A4 ou largeur personnalisée.",
            "Importez un logo d’entreprise indépendant (PNG, JPEG, WebP ou SVG) pour ce profil ou supprimez-le sans toucher aux autres profils.",
            "Réglez le nombre de copies, la police, la taille, l’interligne et les marges, vérifiez l’aperçu en direct, imprimez un reçu de test et cliquez sur Enregistrer.",
          ],
          expected: "Chaque application imprime proprement selon son imprimante, son format et son logo sans écraser les réglages d’une autre application.",
          notes: [
            "Les profils d’impression et logos sont automatiquement inclus dans les sauvegardes Format v3.",
            "L’impression conserve toujours une palette claire lisible, même si le Mode sombre est actif à l’écran.",
          ]
        },
        set_receipts: {
          title: "Mise en page des reçus et Studio de personnalisation",
          purpose: "Choisir les champs visibles sur les reçus et personnaliser des modèles réutilisables pour factures, reçus, devis, commandes et relevés.",
          where: "JENESIS Paramètres & Point d’accès → onglet Impression et Studio de personnalisation des documents.",
          steps: [
            "Activez ou masquez sur le reçu le logo, l’adresse, le téléphone, le courriel, le caissier, le client, les totaux et le message de pied de page, et personnalisez l’en-tête et le pied de page.",
            "Ouvrez le Studio de personnalisation des documents pour créer, modifier, dupliquer ou définir par défaut des modèles pour factures, reçus, bons de commande et relevés clients.",
            "Adaptez la couleur d’accent, l’en-tête, les colonnes visibles, les blocs de signature/notes et les mentions légales grâce à l’aperçu en direct.",
            "Enregistrez le modèle pour l’appliquer immédiatement aux impressions de l’entreprise active.",
          ],
          expected: "Les reçus et documents A4 reflètent fidèlement l’identité visuelle et la mise en page choisies par votre entreprise.",
          notes: [
            "Tous les modèles personnalisés sont isolés par entreprise et sauvegardés au Format v3.",
            "Chaque option affichée dans Impression agit directement sur le rendu réel des documents.",
          ]
        },
        set_backup: {
          title: "Export de sauvegarde, inspection préalable et restauration",
          purpose: "Exporter des sauvegardes Format v3 vérifiées par SHA-256 (44 tables), inspecter chaque fichier avant restauration et restaurer en sécurité un fichier Format v3 ou hérité JENESIS 1.0.3 Format v2.",
          where: "JENESIS Paramètres & Point d’accès → onglet Sauvegarde et restauration.",
          steps: [
            "Vérifiez le dossier de copies de sécurité affiché sur la carte Export (configuré dans Réseau & Maintenance ou au démarrage) puis cliquez sur Télécharger la sauvegarde complète (.json) pour exporter un fichier Format v3 contenant les 44 tables de l’entreprise.",
            "Pour restaurer, cliquez sur Choisir un fichier de sauvegarde (.json) et sélectionnez un fichier Format v3 ou un fichier hérité JENESIS 1.0.3 Format v2 (28 tables).",
            "Examinez le panneau d’inspection préalable automatique : statut vérifié, empreinte SHA-256 valide, correspondance d’entreprise, version de format, comptage des tables/enregistrements et éventuel avertissement Format v2. Tout fichier altéré, déséquilibré ou d’une autre entreprise est bloqué immédiatement.",
            "Saisissez votre mot de passe Administrateur actuel, tapez RESTORE en majuscules et cliquez sur Restaurer la sauvegarde. JENESIS crée d’abord une copie VACUUM INTO vérifiée dans le dossier configuré, restaure l’entreprise en une transaction atomique, puis déconnecte uniquement les sessions actives de cette entreprise.",
          ],
          expected: "L’entreprise restaurée retrouve un état complet, équilibré et intègre sans jamais modifier les autres entreprises ni les comptes utilisateurs.",
          notes: [
            "Les comptes utilisateurs, mots de passe, sessions, permissions, accès applicatifs et journaux d’audit ne sont jamais inclus ni écrasés par une sauvegarde logique.",
            "Seules les sessions actives de l’entreprise restaurée sont déconnectées (y compris la vôtre) ; les utilisateurs connectés à une autre entreprise poursuivent leur travail sans coupure.",
            "Les tentatives de restauration sont limitées en fréquence et enregistrées dans le journal d’audit.",
          ]
        },
        set_languages: {
          title: "La langue",
          purpose: "Utiliser JENESIS en anglais, en français ou en kinyarwanda.",
          where: "Le choix de la langue en haut de l'écran, ou appuyez sur Alt+L.",
          steps: [
            "Cliquez sur la langue en haut de l'écran, ou appuyez sur Alt+L pour passer de l'une à l'autre.",
            "Choisissez English, Français ou Kinyarwanda.",
          ],
          expected: "Toute l'interface change de langue d'un coup, et votre choix est retenu.",
          notes: [
            "La langue est la vôtre : elle ne change pas ce que les autres utilisateurs voient sur leur propre ordinateur.",
            "Les documents déjà imprimés restent dans la langue où ils ont été imprimés.",
          ]
        },
        set_theme: {
          title: "L'apparence claire et sombre",
          purpose: "Travailler en pleine lumière ou dans une pièce sombre sans fatiguer les yeux.",
          where: "La commande d'apparence en haut de l'écran, ou appuyez sur Alt+T.",
          steps: [
            "Appuyez sur Alt+T, ou cliquez sur la commande d'apparence, pour passer de clair à sombre ou à « suivre l'ordinateur ».",
            "Suivre l'ordinateur signifie que JENESIS adopte le réglage utilisé par Windows.",
          ],
          expected: "L'interface change immédiatement et votre choix est retenu.",
          notes: [
            "Chaque application JENESIS retient sa propre apparence : la caisse peut être claire pendant que le bureau est sombre.",
            "Les couleurs des quatre applications ne changent jamais : Vente est rouge, Réseau & Maintenance est verte, Comptabilité & Gestion est bleue, Paramètres & Point d'accès est jaune, en clair comme en sombre.",
          ]
        },
        set_preferences: {
          title: "Les préférences",
          purpose: "Les choix qui sont les vôtres et ceux de personne d'autre.",
          where: "En haut de l'écran et dans l'onglet Apparence.",
          steps: [
            "La langue, l'apparence, votre mot de passe et vos propres informations n'appartiennent qu'à vous.",
            "Changez votre mot de passe depuis votre nom en haut à droite quand le programme vous le demande, ou quand vous le voulez.",
          ],
          expected: "JENESIS s'affiche et se lit comme vous le préférez, sans affecter les autres utilisateurs.",
          notes: [
            "Votre langue et votre apparence vous suivent, pas l'ordinateur : une caisse partagée reste la vôtre.",
            "Certains réglages, comme les coordonnées de l'entreprise et les taxes, appartiennent à tout le monde et demandent un administrateur.",
          ]
        },
        set_options: {
          title: "Vue d’ensemble des options de configuration",
          purpose: "Carte rapide de chaque onglet administratif de JENESIS Paramètres & Point d’accès et de son impact au quotidien.",
          where: "Les onglets de navigation supérieurs de JENESIS Paramètres & Point d’accès.",
          steps: [
            "Entreprise — créer, changer, archiver ou supprimer une entreprise et tenir à jour le profil légal et fiscal.",
            "Devises — gérer la devise de base, les devises ISO 4217 actives et les taux de change datés.",
            "Taxes — configurer les taux de TVA/taxes de vente et d’achat (la désactivation préserve l’historique).",
            "Utilisateurs et accès — gérer les six rôles, l’accès aux 4 applications et les permissions détaillées.",
            "Impression — configurer les profils indépendants, logos d’entreprise et modèles du Studio de documents.",
            "Apparence et Langue — choisir Mode clair, Mode sombre ou Système, ainsi que English, Français ou Ikinyarwanda.",
            "Sauvegarde et restauration — exporter au Format v3, inspecter avant restauration et restaurer avec copie de sécurité vérifiée.",
          ],
          expected: "Chaque famille de réglages se trouve immédiatement et se propage en direct vers les autres applications JENESIS.",
          notes: [
            "Le partage réseau, le choix du dossier de copies de sécurité et la vérification des fichiers .db complets s’effectuent dans JENESIS Réseau & Maintenance.",
            "Les taux de taxe ou de change obsolètes sont désactivés plutôt que supprimés afin de préserver les anciennes factures.",
          ]
        },
        set_troubleshooting: {
          title: "Quand un réglage ne marche pas",
          purpose: "Comprendre pourquoi un changement n'a pas pris effet.",
          where: "N'importe où dans JENESIS Paramètres & Point d'accès.",
          steps: [
            "« Je n'arrive pas à ouvrir un onglet » — il faut être administrateur. Demandez à l'un d'eux, ou connectez-vous comme tel.",
            "« Mon imprimante n'est pas dans la liste » — vérifiez qu'elle est allumée et installée dans Windows. Appuyez sur Actualiser pour chercher à nouveau.",
            "« Le reçu est coupé » — le format de papier ne correspond pas au rouleau. Essayez 58 mm ou 80 mm, et regardez l'aperçu.",
            "« J'ai enregistré la mise en page mais la caisse imprime comme avant » — le réglage appartient à l'application où vous étiez. Refaites-le dans l'application depuis laquelle vous imprimez.",
            "« La langue n'a pas changé partout » — un document déjà imprimé garde la langue dans laquelle il a été imprimé.",
          ],
          expected: "Vous savez pourquoi c'est arrivé et quoi faire.",
          notes: [
            "Rien dans les Paramètres ne supprime la comptabilité. Même une restauration est un acte délibéré, appuyé sur une sauvegarde.",
          ]
        },
        credits: {
          title: "Qui a fait JENESIS",
          purpose: "Savoir qui contacter au sujet du programme.",
          where: "Cette section figure à la fin de chaque guide JENESIS.",
          steps: [
            "JENESIS est créé et développé par KAYIGANWA JACQUES.",
          ],
          expected: "Vous savez à qui appartient le programme et qui le développe.",
          notes: [
            "Ce guide documente le programme tel qu'il est. Il ne décrit que des fonctions qui existent dans JENESIS.",
          ]
        },
      }
    },
    rw: {
      guideTitle: "Uburyo bwo gukoresha JENESIS Igenamiterere & Ahantu ho Kwinjirira",
      guideIntro: "Ubufasha bugufi bwo gushyiraho JENESIS: ibyapa, imiterere y'inyemezabwishyu, ururimi, imiterere y'umucyo n'umwijima, n'amahitamo agena uko ubucuruzi bwandikwa.",
      closingNote: "Ibyo uhindura hano byose bireba imyitwarire ya JENESIS. Nta na kimwe gisiba ibyanditswe.",
      sections: {
        set_overview: {
          title: "Umumaro n’imbibi za Igenamiterere & Ahantu ho Kwinjirira",
          purpose: "Guhuza ubuyobozi bw’ibigo, amafaranga, imisoro, abakoresha, uburenganzira kuri porogaramu 4, imyirondoro y’icapiro yigenga, imiterere y’inyandiko, ururimi, isura no kubika kopi za Format v3.",
          where: "JENESIS Igenamiterere & Ahantu ho Kwinjirira (ibara ry’umuhondo) — ibice biri hejuru ku kirahure.",
          steps: [
            "Fungura JENESIS Igenamiterere & Ahantu ho Kwinjirira winjire nk’Umuyobozi (cyangwa umukoresha wemerewe).",
            "Simbuka hagati y’ibice by’Ikigo, Amafaranga, Imisoro, Abakoresha n’uburenganzira, Icapo, Isura, Ururimi no Kubika Kopi n’Igarura.",
            "Buri mpinduka yabitswe izamura nomero y’igenamiterere kugira ngo andi madirishya ya JENESIS afunguye ahite avugurura amakuru.",
          ],
          expected: "Amagenamiterere yose y’ikigo, umutekano, amafaranga, icapiro no kubika kopi ari mu gice kimwe cyihariye.",
          notes: [
            "JENESIS Igenamiterere & Ahantu ho Kwinjirira ntishyiraho igurisha, kugura cyangwa inyandiko z’ibaruramari, ntigaragaza urutonde rw’abakiriya cyangwa raporo z’imari, kandi Mubarampuzandengo n’Ubutumwa ntibibamo.",
            "Impinduka z’uburenganzira n’iz’ikigo zihita zikora kuri porogaramu enye zose za JENESIS.",
          ]
        },
        set_companies: {
          title: "Gushyiraho no gucunga ibigo byinshi",
          purpose: "Gushinga ibigo byigenga, guhindura ikigo gikora, kuvugurura umwirondoro w’amategeko, kubika mu mateka ikigo kidakora no gusiba mu mutekano ikigo kitagikenewe.",
          where: "JENESIS Igenamiterere & Ahantu ho Kwinjirira → igice cy’Ikigo.",
          steps: [
            "Vugurura izina ry’ikigo, aderesi, telefoni, imeri, nomero y’umusoro, umwaka w’imari n’uburyo bwo kubara ububiko hanyuma ukande Bika.",
            "Kanda Gushinga ikigo gishya kugira ngo utangize ikigo gifite urutonde rwa konti, ifaranga shingiro, ububiko bw’ibanze, imisoro n’urutonde rwa nomero byacyo.",
            "Koresha Kubika mu mateka ku kigo kidakoreshwa kugira ngo amateka yacyo agumeho, cyangwa Kugarura kugira ngo cyongere gikore.",
            "Koresha Gusiba burundu (Umuyobozi gusa) utanze ijambobanga, kode y’ikigo no kwandika DELETE ; JENESIS ibanza gukora kopi y’umutekano yemejwe mbere yo gusiba.",
          ],
          expected: "Ibigo byinshi bikorera neza muri dosiye imwe y’ububiko bwa JENESIS nta kuvangirana kw’amakuru.",
          notes: [
            "Buri kigo kigira amafaranga, ibipimo by’ivunjisha, imyirondoro y’icapiro, ibirango n’imiterere y’inyandiko byacyo byihariye.",
            "Gucunga ibigo bisaba uburenganzira bwa company:manage.",
          ]
        },
        set_currencies: {
          title: "Amafaranga n’ibipimo by’ivunjisha",
          purpose: "Gucunga ifaranga shingiro ry’ikigo gikora, gufungura andi mafaranga yo ku rutonde rwa ISO 4217 no kubika ibipimo by’ivunjisha bifite itariki.",
          where: "JENESIS Igenamiterere & Ahantu ho Kwinjirira → igice cy’Amafaranga.",
          steps: [
            "Reba Ifaranga shingiro rikora. Mbere y’uko inyandiko y’ibaruramari ya mbere yemezwa, ushobora guhindura ifaranga shingiro ukoresheje ifaranga iryo ari ryo ryose rya ISO 4217 (harimo XAF/FCFA, RWF na JPY adafite ibice).",
            "Ongeraho amafaranga y’amahanga ukoresha mu kugurisha cyangwa kugura uyakuye ku rutonde rwa ISO 4217, cyangwa uhagarike atagikoreshwa.",
            "Andika ibipimo by’ivunjisha bifite itariki hagati y’ifaranga ry’amahanga n’ifaranga shingiro, wongereho inkomoko n’ibisobanuro ubishatse.",
            "Hagarika ibipimo bishaje aho kubisiba kugira ngo fagitire na raporo za kera bigumane ukuri.",
          ],
          expected: "Porogaramu zose za JENESIS zerekana imibare ku rugero nyarwo rw’ibice bya buri faranga kandi zigakoresha igipimo giheruka.",
          notes: [
            "Iyo inyandiko z’ibaruramari zimaze kwemezwa mu kigo, guhindura ifaranga shingiro birafungwa kugira ngo ibitabo bitangirikira.",
            "Isuzuma rya FX ryo ku musozo w’igihe rikorerwa muri JENESIS Ibaruramari & Ubucuruzi.",
          ]
        },
        set_access_point: {
          title: "Abakoresha, inshingano n’Uburyo bwo kwinjira muri porogaramu 4",
          purpose: "Gushinga konti z’abakoresha, gutanga rumwe mu nshingano esheshatu zisanzweho, kugena porogaramu enye za JENESIS buri muntu yemerewe gufungura no kunoza uburenganzira burambuye.",
          where: "JENESIS Igenamiterere & Ahantu ho Kwinjirira → igice cy’Abakoresha n’uburenganzira.",
          steps: [
            "Ongeraho umukoresha ufite izina ryo kwinjira, amazina yose, imeri, uruhare (Umuyobozi, Umubaruramari, Ubucuruzi, Gura, Ububiko cyangwa Umucungamutungo) n’ijambobanga ry’agateganyo.",
            "Hitamo porogaramu za JENESIS uwo mukoresha yemerewe gufungura : JENESIS Umucuruzi, JENESIS Ibaruramari & Ubucuruzi, JENESIS Umuyoboro & Kubungabunga na JENESIS Igenamiterere & Ahantu ho Kwinjirira.",
            "Niba bikenewe, hindura uburenganzira bumwe na bumwe bwihariye ku mukoresha.",
            "Hagarika konti z’abakozi bavuye mu kazi cyangwa usabe guhindura ijambobanga kugira ngo umukoresha ahitemo irishya rikomeye ubutaha.",
          ],
          expected: "Buri mukozi yinjira gusa muri porogaramu n’ibikorwa yemerewe, bigenzurwa ku kirahure no kuri seriveri.",
          notes: [
            "Imbibi za porogaramu zigenzurwa kuri seriveri : n’Umuyobozi uri muri JENESIS Umucuruzi ntashobora kugera ku mirimo y’ibaruramari cyangwa kubika kopi.",
            "Guhindura uruhare, imimerere cyangwa uburenganzira bihita bisohora amasesiyo akora y’uwo mukoresha.",
          ]
        },
        set_printers: {
          title: "Amacapiro, imyirondoro yigenga n’ibirango by’ikigo",
          purpose: "Kugena imyirondoro y’icapiro yigenga n’ibirango bitandukanye bya JENESIS Umucuruzi, JENESIS Ibaruramari & Ubucuruzi na JENESIS Igenamiterere & Ahantu ho Kwinjirira.",
          where: "JENESIS Igenamiterere & Ahantu ho Kwinjirira → igice cy’Icapo.",
          steps: [
            "Hitamo umwirondoro w’icapiro ugamije (JENESIS Umucuruzi, JENESIS Ibaruramari & Ubucuruzi cyangwa JENESIS Igenamiterere & Ahantu ho Kwinjirira) ; buri mwirondoro ubikwa ukwabo kuri buri kigo.",
            "Hitamo icapiro n’ingano y’urupapuro : 58 mm, 80 mm, A4 cyangwa ubugari wihitiyemo.",
            "Shyiraho ikirango cy’ikigo cyigenga (PNG, JPEG, WebP cyangwa SVG) kuri uwo mwirondoro cyangwa ugikureho bitabangamiye indi myirondoro.",
            "Tunganya umubare wa kopi, ubwoko n’ingano y’inyuguti, intera n’imbibi, reba ishusho mbere yo gucapa, capa inyemezabuguzi y’igerageza hanyuma ukande Bika.",
          ],
          expected: "Buri porogaramu icapa neza ku icapiro ryayo, ingano y’urupapuro n’ikirango cyayo itahinduye amagenamiterere y’indi porogaramu.",
          notes: [
            "Imyirondoro y’icapiro n’ibirango bijyana na kopi za Format v3.",
            "Icapo rikomeza gukoresha ibara ryera risomeka neza n’iyo Uburyo bw’umwijima bwaba bufunguye ku kirahure.",
          ]
        },
        set_receipts: {
          title: "Imiterere y’inyemezabuguzi n’Icyumba cyo gutegura inyandiko",
          purpose: "Guhitamo amakuru agaragara ku nyemezabuguzi no gutegura imiterere yihariye ya fagitire, inyemezabuguzi, ibiciro by’agateganyo, amategeko n’incamake za konti.",
          where: "JENESIS Igenamiterere & Ahantu ho Kwinjirira → igice cy’Icapo n’Icyumba cyo gutegura inyandiko.",
          steps: [
            "Fungura cyangwa uhishe ku nyemezabuguzi ikirango, aderesi, telefoni, imeri, umukozi wakiriye, umukiriya, igiteranyo n’ubutumwa bwo hasi, unashyireho umutwe n’ubutumwa wihitiyemo.",
            "Fungura Icyumba cyo gutegura inyandiko kugira ngo uhange, uhindure, ukoporore cyangwa ugire iy’ibanze imiterere ya fagitire, inyemezabuguzi, amategeko yo kugura n’incamake z’abakiriya.",
            "Hindura ibara ry’ibanze, umutwe, inkingi zigaragara, imikono/ibisobanuro n’amagambo yo hasi urebera ku ishusho y’ako kanya.",
            "Bika imiterere kugira ngo ihite ikoreshwa mu gucapa kw’ikigo gikora.",
          ],
          expected: "Inyemezabuguzi n’inyandiko za A4 bihura neza n’isura n’amabwiriza by’ikigo cyawe.",
          notes: [
            "Imiterere yose yihariye ibikwa kuri buri kigo kandi ikajyana muri kopi za Format v3.",
            "Buri kintu cyose kigaragara mu Icapo gikora ako kanya ku nyandiko zicapwa.",
          ]
        },
        set_backup: {
          title: "Gukura kopi, isuzuma ry’ibanze no kugarura ikigo",
          purpose: "Gukura kopi za Format v3 zemejwe na SHA-256 (imbonerahamwe 44), gusuzuma buri dosiye mbere yo kugarura no kugarura mu mutekano dosiye ya Format v3 cyangwa iya kera ya JENESIS 1.0.3 Format v2.",
          where: "JENESIS Igenamiterere & Ahantu ho Kwinjirira → igice cyo Kubika Kopi n’Igarura ry’Amakuru.",
          steps: [
            "Reba ububiko bwa kopi z’umutekano bwerekanwa ku ikarita yo Gukura kopi hanyuma ukande Kura Kopi Yuzuye (.json) kugira ngo ukure dosiye ya Format v3 irimo imbonerahamwe 44 zose z’ikigo.",
            "Kugira ngo ugarure, kanda Hitamo dosiye yo gusubiza inyuma (.json) uhitemo kopi ya Format v3 cyangwa iya kera ya JENESIS 1.0.3 Format v2 (imbonerahamwe 28).",
            "Reba icyapa cy’isuzuma ry’ibanze : ireme ryemejwe, SHA-256 nzima, ko ikigo gihura, imiterere, umubare w’imbonerahamwe/amakuru n’ubutumwa bwa Format v2. Dosiye yangiritse, idahura n’ikigo cyangwa idashyitse ihita yangwa.",
            "Andika ijambobanga ry’Umuyobozi ririho, wandike RESTORE mu nyuguti nkuru hanyuma ukande Subiza inyuma backup. JENESIS ibanza gukora kopi ya VACUUM INTO yemejwe mu bubiko bwagenwe, igasubiza ikigo mu gikorwa kimwe, igasohora amasesiyo y’iki kigo gusa.",
          ],
          expected: "Ikigo kigarurwa neza ibitabo biringaniye kandi nta makosa ya FK, mu gihe ibindi bigo n’amakonti y’abakoresha bitahungabanye.",
          notes: [
            "Konti z’abakoresha, amagambobanga, amasesiyo, uburenganzira, ububasha kuri porogaramu n’amakuru y’igenzura ntibishyirwa cyangwa ngo bisimbuzwe na kopi za JSON.",
            "Amasesiyo akora muri iki kigo gusa ni yo asohoka (harimo n’iyawe) ; abakorera mu bindi bigo bakomeza akazi nta nkomyi.",
            "Ibikorwa byo kugarura bigira umubare ntarengwa mu gihe kandi byandikwa mu igenzura.",
          ]
        },
        set_languages: {
          title: "Ururimi",
          purpose: "Gukoresha JENESIS mu Cyongereza, mu Gifaransa cyangwa mu Kinyarwanda.",
          where: "Ihitamo ry'ururimi hejuru ya paji, cyangwa kanda Alt+L.",
          steps: [
            "Kanda ku rurimi hejuru ya paji, cyangwa kanda Alt+L kugira ngo unyure muri eshatu.",
            "Hitamo English, Français cyangwa Kinyarwanda.",
          ],
          expected: "Interface yose ihindura ururimi icyarimwe, kandi icyo wahisemo kiribukwa.",
          notes: [
            "Ururimi ni urwawe: ntiruhindura ibyo abandi bakoresha babona ku mamudasobwa yabo.",
            "Inyandiko zacapwe zisigara mu rurimi zacapiwemo.",
          ]
        },
        set_theme: {
          title: "Imiterere y'umucyo n'umwijima",
          purpose: "Gukora mu rumuri rwinshi cyangwa mu cyumba cyijimye udananiwe amaso.",
          where: "Igenzura ry'imiterere hejuru ya paji, cyangwa kanda Alt+T.",
          steps: [
            "Kanda Alt+T, cyangwa ku igenzura ry'imiterere, kugira ngo unyure hagati y'umucyo, umwijima no gukurikira mudasobwa.",
            "Gukurikira mudasobwa bivuga ko JENESIS ikurikiza imiterere Windows ikoresha.",
          ],
          expected: "Interface irahinduka ako kanya kandi icyo wahisemo kiribukwa.",
          notes: [
            "Buri porogaramu ya JENESIS yibuka imiterere yayo: imashini yo kwishyuriraho ishobora kuba umucyo mu gihe biro biri umwijima.",
            "Amabara ya porogaramu enye ntahinduka: Ubucuruzi ni umutuku, Umuyoboro & Kubungabunga ni icyatsi, Ibaruramari & Ubucuruzi ni ubururu, Igenamiterere & Ahantu ho Kwinjirira ni umuhondo, mu mucyo no mu mwijima.",
          ]
        },
        set_preferences: {
          title: "Ibyo ukunda",
          purpose: "Amahitamo ari ayawe kandi atari ay'undi muntu.",
          where: "Hejuru ya paji no mu gipapuro Imiterere.",
          steps: [
            "Ururimi, imiterere, ijambo ry'ibanga n'amakuru yawe ni ibyawe gusa.",
            "Hindura ijambo ry'ibanga uvuye ku izina ryawe hejuru iburyo igihe porogaramu ibikubajije, cyangwa igihe ubishakiye.",
          ],
          expected: "JENESISA irasa kandi isomwa uko ukunda, nta kugira uwo ihungabanya.",
          notes: [
            "Ururimi n'imiterere yawe biragukurikira, atari mudasobwa: imashini yo kwishyuriraho isangiwe iguma ari iyawe.",
            "Imiterere imwe, nk'amakuru ya sosiyete n'imisoro, ni iya buri wese kandi isaba umuyobozi.",
          ]
        },
        set_options: {
          title: "Incamake y’amagenamiterere",
          purpose: "Ikarita yihuse y’ibice byose by’ubuyobozi muri JENESIS Igenamiterere & Ahantu ho Kwinjirira n’uko buri kimwe gifasha imikorere ya buri munsi.",
          where: "Ibice byo hejuru muri JENESIS Igenamiterere & Ahantu ho Kwinjirira.",
          steps: [
            "Ikigo — gushinga, guhindura, kubika mu mateka cyangwa gusiba ikigo no gucunga umwirondoro w’amategeko n’imari.",
            "Amafaranga — kugena ifaranga shingiro, amafaranga akora ya ISO 4217 n’ibipimo by’ivunjisha bifite itariki.",
            "Imisoro — gucunga imisoro/TVA ku igurisha no kugura (guhagarika ibishaje bibungabunga amateka).",
            "Abakoresha n’uburenganzira — gucunga inshingano esheshatu, uburenganzira kuri porogaramu 4 n’ububasha burambuye.",
            "Icapo — kugena imyirondoro yigenga, ibirango by’ikigo n’imiterere y’inyandiko.",
            "Isura n’Ururimi — guhitamo Uburyo bw’umucyo, Uburyo bw’umwijima cyangwa Sisitemu, no guhitamo English, Français cyangwa Ikinyarwanda.",
            "Kubika Kopi n’Igarura — gukura kopi za Format v3, gukora isuzuma ry’ibanze no kugarura hamwe na kopi y’umutekano yemejwe.",
          ],
          expected: "Buri gice cy’amagenamiterere kiboneka byoroshye kandi impinduka zihita zigera ku zindi porogaramu za JENESIS zifunguye.",
          notes: [
            "Gusangira ku muyoboro, guhindura inzira y’ububiko bwa kopi no gusuzuma dosiye za .db bikorerwa muri JENESIS Umuyoboro & Kubungabunga.",
            "Imisoro cyangwa ibipimo by’ivunjisha bitagikoreshwa birahagarikwa ntibisibwe kugira ngo fagitire za kera zigume ari ukuri.",
          ]
        },
        set_troubleshooting: {
          title: "Iyo imiterere idakora",
          purpose: "Kumenya impamvu impinduka itagize ingaruka.",
          where: "Ahantu hose muri JENESIS Igenamiterere & Ahantu ho Kwinjirira.",
          steps: [
            "« Sinshobora gufungura igipapuro » — bisaba umuyobozi. Saba umwe, cyangwa injira nk'umuyobozi.",
            "« Icapa ryanjye ntiriri ku rutonde » — reba ko ryakongerewe kandi rishyizwe muri Windows. Kanda Ongera urebe kugira ngo wongere ushake.",
            "« Inyemezabwishyu iraciwe » — ingano y'impapuro ntihuye n'umuzingo. Gerageza 58 mm cyangwa 80 mm, kandi urebe igerageza.",
            "« Nabikishije imiterere ariko imashini yo kwishyuriraho iracapa nka mbere » — imiterere ni iya porogaramu wari urimo. Yongere uyishyire muri porogaramu ucapisha.",
            "« Ururimi ntirwahindutse hose » — inyandiko icapwe isigara mu rurimi yacapiwemo.",
          ],
          expected: "Uzi impamvu byabaye n'icyo gukora.",
          notes: [
            "Nta kintu mu Imiterere gisiba ibaruramari. Ndetse no gusubiza amakuru ni igikorwa cyatekerejweho, gishingiye ku bubiko bw'amakuru.",
          ]
        },
        credits: {
          title: "Uwakoze JENESIS",
          purpose: "Kumenya uwo wabaza kuri porogaramu.",
          where: "Iki gice kiri ku musozo wa buri gafasha ka JENESIS.",
          steps: [
            "JENESIS yakozwe kandi itezwa imbere na KAYIGANWA JACQUES.",
          ],
          expected: "Uzi uwo porogaramu ari we n'uyiteza imbere.",
          notes: [
            "Ubu bufasha busobanura porogaramu uko iri. Busobanura gusa ibikorwa bihari muri JENESIS.",
          ]
        },
      }
    },
  },
};
