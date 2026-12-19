(() => {
  "use strict";

  function makeUser(id, screenName, { following, followedBy, useLegacyOnly = false, name } = {}) {
    if (useLegacyOnly) {
      return {
        result: {
          __typename: "User",
          rest_id: id,
          legacy: {
            screen_name: screenName,
            name: name || screenName,
            following,
            followed_by: followedBy,
          },
        },
      };
    }
    return {
      result: {
        __typename: "User",
        rest_id: id,
        core: {
          screen_name: screenName,
          name: name || screenName,
        },
        relationship_perspectives: {
          following,
          followed_by: followedBy,
        },
      },
    };
  }

  function makeTweetEntry({
    id,
    text,
    user,
    quote = null,
    retweetOf = null,
    socialContext = null,
    visibilityWrapped = false,
    noteText = null,
    cardTitle = null,
    altText = null,
  }) {
    let tweetObj = {
      __typename: "Tweet",
      rest_id: id,
      core: { user_results: user },
      legacy: {
        id_str: id,
        full_text: text,
      },
    };

    if (noteText) {
      tweetObj.note_tweet = {
        note_tweet_results: {
          result: { text: noteText },
        },
      };
    }

    if (cardTitle) {
      tweetObj.card = {
        legacy: {
          binding_values: [
            { key: "title", value: { string_value: cardTitle } },
          ],
        },
      };
    }

    if (altText) {
      tweetObj.legacy.extended_entities = {
        media: [{ ext_alt_text: altText }],
      };
    }

    if (quote) {
      tweetObj.quoted_status_result = { result: quote };
    }

    if (retweetOf) {
      tweetObj.legacy.retweeted_status_result = { result: retweetOf };
    }

    if (visibilityWrapped) {
      tweetObj = {
        __typename: "TweetWithVisibilityResults",
        tweet: tweetObj,
      };
    }

    const itemContent = {
      __typename: "TimelineTweet",
      itemType: "TimelineTweet",
      tweet_results: { result: tweetObj },
    };
    if (socialContext) {
      itemContent.socialContext = socialContext;
    }

    return {
      entryId: `tweet-${id}`,
      sortIndex: String(9000000000 - Number(id) || 1),
      content: {
        __typename: "TimelineTimelineItem",
        itemContent,
      },
    };
  }

  function makeHomeTimelineResponse(entries) {
    return {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [
              {
                type: "TimelineAddEntries",
                entries: [
                  ...entries,
                  {
                    entryId: "cursor-bottom-12345",
                    sortIndex: "1",
                    content: {
                      __typename: "TimelineTimelineCursor",
                      cursorType: "Bottom",
                      value: "DAAHCgABcursor",
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    };
  }

  function buildSampleTimeline() {
    const friend = makeUser("100", "amigo_dev", { following: true, name: "Amigo Dev" });
    const stranger1 = makeUser("201", "random_rage", { following: false });
    const stranger2 = makeUser("202", "guru_pix", { following: false });
    const stranger3 = makeUser("203", "redpill_br", { following: false });
    const strangerMutual = makeUser("204", "conhecido_ok", { following: false });
    const legacyFriend = makeUser("105", "legacy_amigo", { following: true, useLegacyOnly: true });

    const quoteRage = {
      __typename: "Tweet",
      rest_id: "9001",
      core: { user_results: stranger3 },
      legacy: {
        id_str: "9001",
        full_text: "Homem de alto valor nunca paga a conta pra mulher interesseira",
      },
    };

    return makeHomeTimelineResponse([
      // Deve passar: normal, sem termo flagged
      makeTweetEntry({
        id: "1",
        text: "Acabei de atualizar meu Arch/CachyOS com kernel novo, tudo rodando liso em 2026 com css3!",
        user: stranger1,
      }),
      // Deve ocultar: ragebait de estranho fora da bolha (com TweetWithVisibilityResults)
      makeTweetEntry({
        id: "2",
        text: "Voce nao vai acreditar nesse segredo! Leia antes que apaguem https://t.co/xyz123",
        user: stranger1,
        visibilityWrapped: true,
      }),
      // Deve liberar: amigo de 1º grau comentando sobre redpill
      makeTweetEntry({
        id: "3",
        text: "Essa onda de redpill tá estragando o feed inteiro",
        user: friend,
      }),
      // Deve ocultar: amigo dando dunk em QT de estranho com ragebait
      makeTweetEntry({
        id: "4",
        text: "olha que absurdo esse cara falando",
        user: friend,
        quote: quoteRage,
      }),
      // Deve liberar: socialContext nativo com 3 conexões em comum
      makeTweetEntry({
        id: "5",
        text: "99% das pessoas nao sabem disso sobre produtividade",
        user: strangerMutual,
        socialContext: {
          __typename: "TimelineGeneralContext",
          contextType: "Follow",
          text: "Seguido por Alice e outros 2 que você segue",
        },
      }),
      // Deve ocultar: golpe tigrinho / note_tweet
      makeTweetEntry({
        id: "6",
        text: "Clique aqui...",
        noteText: "Renda extra no PIX todo dia com o tigrinho, link na bio!",
        user: stranger2,
      }),
      // Deve liberar: card sobre linux / beterraba (não deve dar falso positivo em 'bet')
      makeTweetEntry({
        id: "7",
        text: "Receita deliciosa de suco de beterraba para o treino",
        user: stranger2,
      }),
      // Deve liberar: amigo no schema legacy
      makeTweetEntry({
        id: "8",
        text: "Tigrinho é puro golpe gente, cuidado",
        user: legacyFriend,
      }),
    ]);
  }

  window.__XBF_FIXTURES__ = {
    makeUser,
    makeTweetEntry,
    makeHomeTimelineResponse,
    buildSampleTimeline,
  };
})();
